(() => {
  if (customElements.get('assist-hero-card')) return;

  const NO_VALUE = 'k. A.';
  const ERRORS = {
    timeout: 'Zeitüberschreitung. Bitte noch einmal versuchen.',
    connection: 'Keine Verbindung zu Home Assistant.',
    'stt-no-text-recognized': 'Ich habe nichts verstanden.',
    NotAllowedError: 'Mikrofon nicht erlaubt. Bitte den Zugriff in den Browser- oder App-Einstellungen freigeben.',
    SecurityError: 'Mikrofon nicht erlaubt. Bitte den Zugriff in den Browser- oder App-Einstellungen freigeben.',
    NotFoundError: 'Kein Mikrofon gefunden.',
    NotReadableError: 'Das Mikrofon wird gerade von einer anderen App verwendet.',
  };
  const DOUBLE_CLICK_MS = 600;
  const ERR_CONNECTION_LOST = 3; // home-assistant-js-websocket
  // Below voice_debug.chat, whose INFO records voice_debug.py writes to its own file.
  const TIMING_LOGGER = 'voice_debug.chat.assist_hero';
  const BLOCK_MS = 64;
  const MAX_SILENCE_MS = 1000;

  // placeholder: text in the input; label: action of the button; status: for screen readers.
  const STATES = {
    idle: { placeholder: 'Was soll ich tun?', label: 'Sprachbefehl', status: '' },
    send: { placeholder: '', label: 'Senden', status: '' },
    pending: { placeholder: 'Einen Moment …', label: 'Aufnahme abbrechen', status: 'Mikrofon startet.' },
    live: { placeholder: '', label: 'Aufnahme beenden und senden', status: 'Aufnahme läuft. Jetzt sprechen.' },
    busy: { placeholder: 'Wird bearbeitet …', label: 'Sprachbefehl', status: 'Wird bearbeitet.' },
  };

  const number = (state) => (state ? parseFloat(state.state) : NaN);
  const watts = (value, sign = '') => (isFinite(value) ? `${sign}${Math.round(value)} W` : NO_VALUE);

  const KINDS = {
    lights: {
      name: 'Licht',
      view(states, item) {
        const on = item.entities.filter((id) => states[id]?.state === 'on').length;
        const text = on ? `${on}/${item.entities.length} an` : 'Alles aus';
        return [on ? 'mdi:lightbulb-on' : 'mdi:lightbulb-off-outline', on ? 'warning' : 'success', text];
      },
    },
    solar: {
      name: 'Solar',
      view: (states, item) => ['mdi:weather-sunny', 'warning', watts(number(states[item.entity]))],
    },
    grid: {
      name: 'Netz',
      view(states, item) {
        const value = number(states[item.entity]);
        let color = 'secondary-text';
        if (isFinite(value)) color = value > 5 ? 'error' : value < -5 ? 'warning' : 'success';
        return ['mdi:transmission-tower', color, watts(value, value > 0 ? '+' : '')];
      },
    },
    person: {
      name: 'Person',
      view(states, item, name) {
        const home = states[item.entity]?.state === 'home';
        return home
          ? ['mdi:account', 'success', name, 'zu Hause']
          : ['mdi:account-off-outline', 'secondary-text', name, 'unterwegs'];
      },
    },
    covers: {
      name: 'Rollläden',
      view(states, item, name) {
        const off = states[item.schedule]?.state === 'off';
        const time = states[item.entity];
        const { hour, minute } = time?.attributes || {};
        let value = time ? time.state : NO_VALUE;
        if (hour !== undefined) value = [hour, minute].map((part) => String(part).padStart(2, '0')).join(':');
        if (off) value = 'aus';
        return ['mdi:blinds', off ? 'disabled-text' : 'info', `${name} ${value}`, value];
      },
    },
  };

  const platform = () => {
    const { userAgent, maxTouchPoints } = navigator;
    let system = 'other';
    // iOS can claim to be a Mac on large screens.
    if (/iPhone|iPad/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1)) system = 'ios';
    else if (/Android/.test(userAgent)) system = 'android';
    return /Home ?Assistant/.test(userAgent) ? `${system}-app` : system;
  };

  // Mono 16-bit PCM in blocks of BLOCK_MS (1024 samples at 16 kHz).
  const WORKLET = `registerProcessor('assist-hero-recorder', class extends AudioWorkletProcessor {
    constructor() { super(); this.block = new Int16Array(Math.round(sampleRate * ${BLOCK_MS / 1000})); this.size = 0; }
    process([[samples]]) {
      for (const sample of samples || []) {
        const s = Math.max(-1, Math.min(1, sample));
        this.block[this.size++] = s < 0 ? s * 0x8000 : s * 0x7fff;
        if (this.size === this.block.length) { this.port.postMessage(this.block.slice()); this.size = 0; }
      }
      return true;
    }
  });`;

  // The level of each audio block as a bar; bars move left as audio arrives and stop when it stops.
  class LevelWave {
    constructor(canvas) {
      this._canvas = canvas;
      this._context = canvas.getContext('2d');
    }

    start() {
      if (this._frame) return;
      this._levels = [];
      this._count = 0;
      this._position = 0;
      this._time = performance.now();
      this._still = matchMedia('(prefers-reduced-motion:reduce)').matches;
      this._frame = requestAnimationFrame((now) => this._draw(now));
    }

    stop() {
      cancelAnimationFrame(this._frame);
      this._frame = null;
    }

    push(samples) {
      let sum = 0;
      for (const sample of samples) sum += sample * sample;
      const decibels = 20 * Math.log10(Math.sqrt(sum / samples.length) / 0x8000);
      this._levels.unshift(Math.max(0, Math.min(1, (decibels + 55) / 40)));
      this._levels.length = Math.min(this._levels.length, 200);
      this._count += 1;
    }

    _draw(now) {
      this._frame = requestAnimationFrame((next) => this._draw(next));
      const { _canvas: canvas, _context: context } = this;
      const { clientWidth: width, clientHeight: height } = canvas;
      const scale = window.devicePixelRatio || 1;
      if (canvas.width !== Math.round(width * scale) || canvas.height !== Math.round(height * scale)) {
        canvas.width = Math.round(width * scale);
        canvas.height = Math.round(height * scale);
      }
      const steps = Math.max(0, now - this._time) / BLOCK_MS;
      this._time = now;
      // Even speed although the blocks arrive unevenly.
      this._position = Math.min(this._count, this._position + steps + (this._count - this._position) * 0.06);

      context.setTransform(scale, 0, 0, scale, 0, 0);
      context.clearRect(0, 0, width, height);
      context.fillStyle = getComputedStyle(canvas).color;
      const pitch = 6;
      const bars = Math.ceil(width / pitch) + 1;
      const behind = this._count - this._position;
      for (let i = 0; i < bars + behind; i++) {
        let level = this._levels[i] || 0;
        let x = width - 3 - (i - behind) * pitch;
        if (this._still) {
          // A meter that fills from the left instead of moving bars.
          x = i * pitch;
          level = 0.25;
          context.globalAlpha = i === 0 || i / bars < (this._levels[0] || 0) ? 1 : 0.3;
        }
        const size = 3 + level * (height - 3);
        context.beginPath();
        context.roundRect(x, (height - size) / 2, 3, size, 1.5);
        context.fill();
      }
      context.globalAlpha = 1;
    }
  }

  const TEMPLATE = `<style>
    :host{display:block;container-type:inline-size;color:var(--primary-text-color)}
    *{box-sizing:border-box}
    [hidden]{display:none!important}
    .hero{--line:color-mix(in srgb,var(--primary-text-color) 24%,transparent);
      display:flex;flex-direction:column;align-items:center;max-width:720px;margin:auto;
      padding:calc(clamp(48px,20vh,190px) + var(--safe-area-inset-top,env(safe-area-inset-top,0px))) 0 8px}
    .clock{font-size:84px;font-weight:700;line-height:1;letter-spacing:-1px;font-variant-numeric:tabular-nums}
    .date{font-size:16px;font-weight:500;margin:10px 0 26px}
    form{width:100%;height:60px;display:flex;align-items:center;gap:10px;padding:0 8px 0 17px;
      background:var(--card-background-color);border:1px solid var(--line);border-radius:20px;
      box-shadow:0 0 44px color-mix(in srgb,var(--primary-color) 17%,transparent);
      transition:background-color .15s,border-color .15s,box-shadow .15s}
    form:focus-within{border-color:var(--primary-color)}
    form>ha-icon{color:var(--primary-color);--mdc-icon-size:22px}
    .field{position:relative;flex:1;min-width:0;height:100%}
    input{width:100%;height:100%;padding:0;background:none;border:0;outline:0;color:inherit;font:inherit;font-size:16px}
    input::placeholder{color:var(--secondary-text-color);opacity:1}
    button{font:inherit;color:inherit;background:none;border:0;cursor:pointer;-webkit-tap-highlight-color:transparent;touch-action:manipulation}
    button:focus-visible{outline:2px solid var(--primary-color);outline-offset:-2px}
    button:active{background:color-mix(in srgb,var(--primary-text-color) 16%,transparent)}
    @media (hover:hover){button:hover:not(:active){background:color-mix(in srgb,var(--primary-text-color) 8%,transparent)}}
    .go{flex:none;display:grid;place-items:center;width:44px;height:44px;padding:0;border-radius:14px;--mdc-icon-size:23px}
    .go>*{grid-area:1/1}
    [data-state=send] .go,[data-state=live] .go{background:var(--primary-color)!important;color:var(--text-primary-color)}
    [data-state=send] .go:focus-visible,[data-state=live] .go:focus-visible{outline-color:var(--primary-text-color)}
    .go:active{transform:scale(.94)}
    .go[aria-disabled=true]{cursor:default}
    [data-state=send] .go[aria-disabled=true]{opacity:.45}
    .ring,.stop,.dots,.voice{display:none}
    [data-state=pending] form{border-color:var(--line);box-shadow:none}
    [data-state=pending] :is(form>ha-icon,.go){color:var(--secondary-text-color)}
    [data-state=pending] .go{--mdc-icon-size:18px}
    [data-state=pending] .ring{display:block;width:36px;height:36px;border-radius:50%;
      border:2.5px solid var(--line);border-top-color:currentColor;animation:spin .8s linear infinite}
    @keyframes spin{to{transform:rotate(1turn)}}
    [data-state=live] form{border-color:var(--primary-color);
      background:color-mix(in srgb,var(--primary-color) 12%,var(--card-background-color));
      box-shadow:0 0 0 1px var(--primary-color),0 0 44px color-mix(in srgb,var(--primary-color) 38%,transparent)}
    [data-state=live] :is(.go ha-icon,input),[data-state=busy] .go ha-icon{opacity:0}
    [data-state=live] .stop{display:block;width:16px;height:16px;border-radius:4px;background:currentColor}
    [data-state=live] .voice{position:absolute;inset:0;display:flex;align-items:center;gap:14px;pointer-events:none;
      font-size:16px;font-weight:600}
    .prompt{display:grid;white-space:nowrap}
    .prompt span{grid-area:1/1;transition:opacity .2s}
    .prompt:not(.heard) span+span,.prompt.heard span:first-child{opacity:0}
    canvas{flex:1;min-width:0;height:32px;color:var(--primary-color);
      -webkit-mask-image:linear-gradient(90deg,transparent,#000 45% 92%,transparent);mask-image:linear-gradient(90deg,transparent,#000 45% 92%,transparent)}
    [data-state=busy] .dots{display:flex;gap:4px;color:var(--primary-color)}
    .dots i{width:5px;height:5px;border-radius:50%;background:currentColor;animation:wait 1.2s ease-in-out infinite}
    .dots i:nth-child(2){animation-delay:.2s}
    .dots i:nth-child(3){animation-delay:.4s}
    .announce{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
    .log{width:100%;display:flex;flex-direction:column;gap:7px;font-size:14px;line-height:1.35}
    .log p{margin:0;padding:8px 13px;border-radius:16px;max-width:85%;overflow-wrap:anywhere;white-space:pre-line}
    .log p:first-child{margin-top:12px}
    .question{align-self:flex-end;background:color-mix(in srgb,var(--primary-color) 24%,var(--card-background-color))}
    .answer{align-self:flex-start;background:var(--card-background-color);border:1px solid var(--line)}
    .answer.error{border-color:var(--error-color)}
    .wait{animation:wait 1.4s ease-in-out infinite}
    @keyframes wait{50%{opacity:.45}}
    .status{width:100%;margin-top:14px;font-size:14px;font-weight:500}
    .row{display:flex;justify-content:center;margin-bottom:4px}
    .row button{display:flex;align-items:center;gap:6px;min-width:44px;min-height:44px;padding:0 9px;border-radius:12px;
      white-space:nowrap;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none}
    .row ha-icon{flex:none;--mdc-icon-size:18px}
    .row span{overflow:hidden;text-overflow:ellipsis}
    @container (max-width:345px){.status{font-size:13px}.row button{padding:0 5px;gap:4px}}
    @container (min-width:640px){
      .hero{padding-top:calc(clamp(40px,12.5vh,140px) + var(--safe-area-inset-top,env(safe-area-inset-top,0px)))}
      .clock{font-size:124px;letter-spacing:-2px}
      .date{font-size:21px;margin:14px 0 32px}
      form{height:68px;border-radius:22px;padding-right:11px}
      input,[data-state=live] .voice{font-size:18px}
      .log{font-size:16px}
      .status{display:flex;flex-wrap:wrap;justify-content:center;margin-top:28px;font-size:16px}
      .row{display:contents}
      .row button{padding:0 11px}
    }
    @container (min-width:640px) and (max-width:719px){.row button{padding:0 6px;gap:5px}}
    @media (prefers-reduced-motion:reduce){
      *{animation:none!important;transition:none!important}
      .go:active{transform:none}
      canvas{-webkit-mask-image:none;mask-image:none}
    }
  </style>
  <div class="hero">
    <div class="clock" role="timer" aria-label="Uhrzeit"></div>
    <div class="date"></div>
    <form>
      <ha-icon icon="mdi:creation" aria-hidden="true"></ha-icon>
      <div class="field">
        <input aria-label="Befehl" autocomplete="off" enterkeyhint="send">
        <div class="voice" aria-hidden="true">
          <div class="prompt"><span>Jetzt sprechen</span><span>Ich höre zu …</span></div>
          <canvas></canvas>
        </div>
      </div>
      <button type="button" class="go">
        <ha-icon aria-hidden="true"></ha-icon>
        <span class="ring"></span><span class="stop"></span><span class="dots"><i></i><i></i><i></i></span>
      </button>
    </form>
    <div class="announce" role="status" aria-live="polite"></div>
    <div class="log" role="log" aria-live="polite"><p class="question" hidden></p><p class="answer" hidden></p></div>
    <div class="status" role="group" aria-label="Status"></div>
  </div>`;

  class AssistHeroCard extends HTMLElement {
    constructor() {
      super();
      this.attachShadow({ mode: 'open' }).innerHTML = TEMPLATE;
      const find = (selector) => this.shadowRoot.querySelector(selector);
      this._hero = find('.hero');
      this._clock = find('.clock');
      this._date = find('.date');
      this._input = find('input');
      this._go = find('.go');
      this._prompt = find('.prompt');
      this._wave = new LevelWave(find('canvas'));
      this._announce = find('.announce');
      this._question = find('.question');
      this._answer = find('.answer');
      this._status = find('.status');
      this._items = [];
      this._run = null;
      this._sentAt = -Infinity;

      this._input.addEventListener('input', () => this._renderInput());
      this._go.addEventListener('click', () => {
        const doubleClick = performance.now() - this._sentAt < DOUBLE_CLICK_MS;
        if (!this._submit() && !this._run && !doubleClick) this._sendVoice();
      });
      find('form').addEventListener('submit', (event) => {
        event.preventDefault();
        this._submit();
      });
      this._onHidden = () => {
        // While the permission prompt is open there is no stream yet; _onAudio checks again.
        if (document.hidden && this._run?.recording && this._run.stream) this._finish(this._run);
        this._tick();
      };
      this._onPageHide = () => {
        if (this._run?.recording) this._finish(this._run);
      };
      this._renderInput();
    }

    setConfig(config) {
      const items = config.items || [];
      for (const item of items) {
        if (!KINDS[item.kind]) throw new Error(`Unbekannter kind: ${item.kind}`);
        if (!item.entity) throw new Error(`entity fehlt (${item.kind})`);
        if (item.kind === 'lights' && !Array.isArray(item.entities)) throw new Error('entities fehlt (lights)');
      }
      this._timeout = (config.timeout || 60) * 1000;
      this._echoCancellation = config.echo_cancellation === true;
      this._items = items.map((item) => this._createItem(item));
      const rows = [];
      for (let i = 0; i < this._items.length; i += 3) {
        const row = document.createElement('div');
        row.className = 'row';
        row.append(...this._items.slice(i, i + 3).map(({ button }) => button));
        rows.push(row);
      }
      this._status.replaceChildren(...rows);
      this._renderStatus();
    }

    set hass(hass) {
      this._hass = hass;
      this._renderStatus();
    }

    getCardSize() {
      return 8;
    }

    getGridOptions() {
      return { columns: 'full', rows: 'auto' };
    }

    connectedCallback() {
      document.addEventListener('visibilitychange', this._onHidden);
      window.addEventListener('pagehide', this._onPageHide);
      this._tick();
    }

    disconnectedCallback() {
      document.removeEventListener('visibilitychange', this._onHidden);
      window.removeEventListener('pagehide', this._onPageHide);
      clearTimeout(this._clockTimer);
      // A command that HA already has keeps running: unsubscribing would cancel it halfway.
      if (this._run?.recording) this._finish(this._run);
    }

    _tick() {
      clearTimeout(this._clockTimer);
      const now = new Date();
      this._clock.textContent = now.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
      this._date.textContent = now.toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' });
      if (this.isConnected) this._clockTimer = setTimeout(() => this._tick(), 60050 - (now.getTime() % 60000));
    }

    _createItem(item) {
      const button = document.createElement('button');
      const icon = document.createElement('ha-icon');
      const text = document.createElement('span');
      button.type = 'button';
      icon.setAttribute('aria-hidden', 'true');
      button.append(icon, text);

      const canHold = item.hold_action && item.hold_action.action !== 'none';
      let timer;
      let pressed = false;
      let held = false;
      button.addEventListener('pointerdown', (event) => {
        pressed = event.button === 0;
        held = false;
        clearTimeout(timer);
        if (canHold && pressed) timer = setTimeout(() => (held = true), 500);
      });
      for (const type of ['pointercancel', 'pointerleave']) {
        button.addEventListener(type, () => {
          clearTimeout(timer);
          if (pressed) held = false; // released outside or scrolled away
          pressed = false;
        });
      }
      // Fires on release, so that the click does not close the dialog it opens.
      button.addEventListener('pointerup', () => {
        clearTimeout(timer);
        pressed = false;
        if (held) this._action(button, item, 'hold');
      });
      button.addEventListener('contextmenu', (event) => event.preventDefault());
      button.addEventListener('click', (event) => {
        const afterHold = held && event.detail > 0;
        held = false;
        if (!afterHold) this._action(button, item, 'tap');
      });
      return { item, button, icon, text };
    }

    // HA's root element runs the action like for its own cards.
    _action(node, config, action) {
      node.dispatchEvent(new CustomEvent('hass-action', { bubbles: true, composed: true, detail: { config, action } }));
    }

    _renderStatus() {
      if (!this._hass) return;
      for (const entry of this._items) {
        const { item, button, icon, text } = entry;
        const kind = KINDS[item.kind];
        const name = item.name || kind.name;
        const [iconName, color, label, value = label] = kind.view(this._hass.states, item, name);
        const key = [iconName, color, label, value].join('|');
        if (key === entry.key) continue;
        entry.key = key;
        icon.setAttribute('icon', iconName);
        icon.style.color = `var(--${color}-color)`;
        text.textContent = label;
        button.setAttribute('aria-label', `${name}: ${value}`);
      }
    }

    _renderInput() {
      const run = this._run;
      const recording = !!run?.recording;
      let state = 'idle';
      if (recording) state = run.live ? 'live' : 'pending';
      else if (this._input.value.trim()) state = 'send';
      else if (run) state = 'busy';
      const { placeholder, label, status } = STATES[state];

      this._hero.dataset.state = state;
      this._input.placeholder = placeholder;
      this._input.readOnly = recording;
      this._prompt.classList.toggle('heard', !!run?.heard);
      this._go.setAttribute('aria-label', label);
      this._go.setAttribute('aria-disabled', String(!!run && !recording));
      this._go.firstElementChild.setAttribute('icon', state === 'send' ? 'mdi:arrow-up' : 'mdi:microphone');
      if (this._announce.textContent !== status) this._announce.textContent = status;
      if (state === 'live') this._wave.start();
      else this._wave.stop();
    }

    _show(question, answer, error = false) {
      for (const [node, text] of [[this._question, question], [this._answer, answer]]) {
        node.hidden = text === null;
        node.classList.toggle('wait', text === '');
        node.textContent = text || '…';
      }
      this._answer.classList.toggle('error', error);
    }

    _submit() {
      const run = this._run;
      const text = this._input.value.trim();
      if (run?.recording) {
        if (run.live) this._stopRecording(run);
        else this._finish(run);
        return true;
      }
      if (run || !text) return false;
      this._sendText(text);
      return true;
    }

    _begin(props) {
      const { connection } = this._hass;
      const run = { connection, question: null, ...props };
      run.onDisconnect = () => this._fail(run, 'connection');
      connection.addEventListener('disconnected', run.onDisconnect);
      this._run = run;
      this._keepAlive(run);
      return run;
    }

    _keepAlive(run) {
      clearTimeout(run.timer);
      run.timer = setTimeout(() => this._fail(run, 'timeout'), this._timeout);
    }

    _finish(run) {
      this._release(run);
      if (run !== this._run) return;
      this._run = null;
      clearTimeout(run.timer);
      run.connection.removeEventListener('disconnected', run.onDisconnect);
      this._unsubscribe(run);
      this._logTiming(run);
      this._renderInput();
    }

    _unsubscribe(run) {
      const { unsubscribe } = run;
      run.unsubscribe = null;
      // Rejects when the connection is gone; the run ended with it.
      if (unsubscribe) Promise.resolve(unsubscribe()).catch(() => {});
    }

    _fail(run, code) {
      if (run !== this._run) return;
      this._finish(run);
      this._show(run.question, ERRORS[code] || `Das hat nicht geklappt${code ? ` (${code})` : ''}.`, true);
    }

    async _start(run, options) {
      try {
        const unsubscribe = await run.connection.subscribeMessage(
          (event) => this._onEvent(run, event),
          {
            type: 'assist_pipeline/run',
            end_stage: 'intent',
            conversation_id: this._conversationId || null,
            ...options,
          },
          // After a reconnect the library would send the command a second time.
          { resubscribe: false },
        );
        run.unsubscribe = unsubscribe;
        if (run !== this._run) this._unsubscribe(run);
      } catch (error) {
        const lost = error === ERR_CONNECTION_LOST || error?.code === ERR_CONNECTION_LOST;
        this._fail(run, lost ? 'connection' : error?.code);
      }
    }

    _onEvent(run, { type, data }) {
      if (run !== this._run) return;
      this._keepAlive(run);
      if (type === 'run-start') {
        run.handlerId = data.runner_data?.stt_binary_handler_id;
      } else if (type === 'stt-start') {
        run.streaming = true;
        for (const chunk of run.chunks.splice(0)) this._sendAudio(run, chunk);
        if (!run.recording) this._sendAudio(run, new Int16Array());
        this._mark(run, 'stt_start');
        this._logTiming(run);
      } else if (type === 'stt-vad-start') {
        run.heard = true;
        this._renderInput();
      } else if (type === 'stt-vad-end') {
        run.streaming = false;
        this._stopRecording(run);
      } else if (type === 'stt-end') {
        run.streaming = false;
        this._stopRecording(run);
        run.question = data.stt_output.text;
        this._show(run.question, '');
      } else if (type === 'intent-end') {
        const { conversation_id: conversationId, response } = data.intent_output;
        this._conversationId = conversationId;
        this._finish(run);
        this._show(run.question, response?.speech?.plain?.speech || 'Erledigt.', response?.response_type === 'error');
      } else if (type === 'error') {
        this._fail(run, data.code);
      } else if (type === 'run-end') {
        this._fail(run);
      }
    }

    _sendText(text) {
      if (!this._hass.connection.connected) {
        this._show(null, ERRORS.connection, true);
        return;
      }
      const run = this._begin({ question: text });
      this._sentAt = performance.now();
      this._input.value = '';
      // Close the on-screen keyboard, it covers the answer.
      if (matchMedia('(pointer: coarse)').matches) this._input.blur();
      this._renderInput();
      this._show(text, '');
      this._start(run, { start_stage: 'intent', input: { text } });
    }

    async _sendVoice() {
      if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia || !window.AudioWorkletNode) {
        const assist = { action: 'assist', pipeline_id: 'preferred', start_listening: true };
        this._action(this, { tap_action: assist }, 'tap');
        return;
      }
      if (!this._hass.connection.connected) {
        this._show(null, ERRORS.connection, true);
        return;
      }
      const run = this._begin({ recording: true, chunks: [], tappedAt: performance.now(), timing: {} });
      this._show(null, null);
      this._renderInput();
      try {
        await this._openMicrophone(run);
      } catch (error) {
        if (run.live) return;
        this._release(run);
        this._fail(run, error?.name);
      }
    }

    async _openMicrophone(run) {
      // Before the first await: iOS only starts audio from within the tap.
      run.context = new AudioContext({ sampleRate: 16000 });
      let recorderReady = this._loadRecorder(run);
      run.stream = await navigator.mediaDevices.getUserMedia({
        audio: this._echoCancellation || { echoCancellation: false, noiseSuppression: true, autoGainControl: true },
      });
      this._mark(run, 'mic');
      if (run !== this._run) {
        this._release(run);
        return;
      }
      let source;
      try {
        source = run.context.createMediaStreamSource(run.stream);
      } catch {
        // Firefox cannot resample a microphone; HA converts other rates to 16 kHz.
        run.context.close();
        run.context = new AudioContext();
        recorderReady = this._loadRecorder(run);
        source = run.context.createMediaStreamSource(run.stream);
      }
      await recorderReady;
      if (run !== this._run) return;
      const recorder = new AudioWorkletNode(run.context, 'assist-hero-recorder');
      recorder.port.onmessage = ({ data }) => this._onAudio(run, data);
      source.connect(recorder);
      await run.context.resume();
    }

    _loadRecorder(run) {
      const url = URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' }));
      const ready = run.context.audioWorklet
        .addModule(url)
        .then(() => this._mark(run, 'module'))
        .finally(() => URL.revokeObjectURL(url));
      // _openMicrophone awaits it only once the microphone is there, or never.
      ready.catch(() => {});
      return ready;
    }

    _onAudio(run, samples) {
      if (!run.recording) return;
      if (!run.live) {
        if (document.hidden) {
          this._finish(run);
          return;
        }
        if (run.timing.audio === undefined) this._mark(run, 'audio');
        // A starting microphone can deliver zeros before any sound; a muted one delivers nothing else.
        const silent = samples.every((sample) => sample === 0);
        const waited = performance.now() - run.tappedAt - run.timing.audio;
        if (silent && waited < MAX_SILENCE_MS) return;
        if (!silent) this._mark(run, 'sound');
        run.live = true;
        this._keepAlive(run);
        this._renderInput();
        window.dispatchEvent(new CustomEvent('haptic', { detail: 'medium' }));
        this._start(run, { start_stage: 'stt', input: { sample_rate: run.context.sampleRate } });
      }
      this._wave.push(samples);
      if (run.streaming) this._sendAudio(run, samples);
      else run.chunks.push(samples);
    }

    _mark(run, step) {
      run.timing[step] = Math.round(performance.now() - run.tappedAt);
    }

    // Milliseconds since the tap, once per recording; "-" is a step that was not reached.
    async _logTiming(run) {
      if (!run.timing || run.timingLogged) return;
      run.timingLogged = true;
      const steps = ['mic', 'module', 'audio', 'sound', 'stt_start'].map((step) => `${step}=${run.timing[step] ?? '-'}`);
      const message = [...steps, `echo_cancellation=${this._echoCancellation}`, `platform=${platform()}`].join(' ');
      try {
        await run.connection.sendMessagePromise({
          type: 'call_service',
          domain: 'system_log',
          service: 'write',
          service_data: { logger: TIMING_LOGGER, level: 'info', message },
        });
      } catch {
        // Only a measurement: the recording goes on without it.
      }
    }

    _release(run) {
      run.recording = false;
      run.stream?.getTracks().forEach((track) => track.stop());
      run.stream = null;
      run.context?.close();
      run.context = null;
    }

    _stopRecording(run) {
      if (!run.recording) return;
      this._release(run);
      if (run.streaming) this._sendAudio(run, new Int16Array());
      this._show('', null);
      this._renderInput();
    }

    // First byte is the handler id; an empty chunk ends the audio.
    _sendAudio(run, samples) {
      if (run.handlerId == null) return;
      const message = new Uint8Array(1 + samples.byteLength);
      message[0] = run.handlerId;
      message.set(new Uint8Array(samples.buffer), 1);
      run.connection.socket.send(message);
    }
  }

  customElements.define('assist-hero-card', AssistHeroCard);
  window.customCards = window.customCards || [];
  window.customCards.push({
    type: 'assist-hero-card',
    name: 'Assist Hero',
    description: 'Uhr, Assist-Eingabe und Statuszeile',
  });
})();
