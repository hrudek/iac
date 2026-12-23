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
  const ERR_CONNECTION_LOST = 3; // home-assistant-js-websocket

  const number = (state) => (state ? parseFloat(state.state) : NaN);
  const watts = (value, sign = '') => (isFinite(value) ? `${sign}${Math.round(value)} W` : NO_VALUE);

  // One entry per item `kind`: returns [icon, colour variable, visible text, spoken value].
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

  // Mono 16-bit PCM in blocks of 1024 samples.
  const WORKLET = `registerProcessor('assist-hero-recorder', class extends AudioWorkletProcessor {
    constructor() { super(); this.block = new Int16Array(1024); this.size = 0; }
    process([[samples]]) {
      for (const sample of samples || []) {
        const s = Math.max(-1, Math.min(1, sample));
        this.block[this.size++] = s < 0 ? s * 0x8000 : s * 0x7fff;
        if (this.size === 1024) { this.port.postMessage(this.block.slice()); this.size = 0; }
      }
      return true;
    }
  });`;

  const TEMPLATE = `<style>
    :host{display:block;container-type:inline-size;color:var(--primary-text-color)}
    *{box-sizing:border-box}
    [hidden]{display:none!important}
    .hero{--line:color-mix(in srgb,var(--primary-text-color) 24%,transparent);
      display:flex;flex-direction:column;align-items:center;max-width:720px;margin:auto;
      padding:calc(clamp(48px,20vh,190px) + var(--safe-area-inset-top,env(safe-area-inset-top,0px))) env(safe-area-inset-right,0px) 8px env(safe-area-inset-left,0px)}
    .clock{font-size:84px;font-weight:700;line-height:1;letter-spacing:-1px;font-variant-numeric:tabular-nums}
    .date{font-size:16px;font-weight:500;margin:10px 0 26px}
    form{width:100%;height:60px;display:flex;align-items:center;gap:10px;padding:0 8px 0 17px;
      background:var(--card-background-color);border:1px solid var(--line);border-radius:20px;
      box-shadow:0 0 44px color-mix(in srgb,var(--primary-color) 17%,transparent)}
    form:focus-within,.listen form{border-color:var(--primary-color)}
    form>ha-icon{color:var(--primary-color);--mdc-icon-size:22px}
    input{flex:1;min-width:0;height:100%;padding:0;background:none;border:0;outline:0;color:inherit;font:inherit;font-size:16px}
    input::placeholder{color:var(--secondary-text-color);opacity:1}
    button{font:inherit;color:inherit;background:none;border:0;cursor:pointer;-webkit-tap-highlight-color:transparent;touch-action:manipulation}
    button:focus-visible{outline:2px solid var(--primary-color);outline-offset:-2px}
    button:active{background:color-mix(in srgb,var(--primary-text-color) 16%,transparent)}
    @media (hover:hover){button:hover:not(:active){background:color-mix(in srgb,var(--primary-text-color) 8%,transparent)}}
    .go{flex:none;width:44px;height:44px;padding:0;border-radius:14px;--mdc-icon-size:23px}
    .send .go,.listen .go,.send .go:hover,.listen .go:hover{background:var(--primary-color)!important;color:var(--text-primary-color)}
    .send .go:focus-visible,.listen .go:focus-visible{outline-color:var(--primary-text-color)}
    .go:active{transform:scale(.94)}
    .go[aria-disabled=true]{opacity:.45;cursor:default}
    .listen .go{animation:pulse 1.6s ease-in-out infinite}
    @keyframes pulse{50%{box-shadow:0 0 0 7px color-mix(in srgb,var(--primary-color) 28%,transparent)}}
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
    @container (min-width:680px){
      .hero{padding-top:calc(clamp(40px,12.5vh,140px) + var(--safe-area-inset-top,env(safe-area-inset-top,0px)))}
      .clock{font-size:124px;letter-spacing:-2px}
      .date{font-size:21px;margin:14px 0 32px}
      form{height:68px;border-radius:22px;padding-right:11px}
      input{font-size:18px}
      .log{font-size:16px}
      .status{display:flex;flex-wrap:wrap;justify-content:center;margin-top:28px;font-size:16px}
      .row{display:contents}
      .row button{padding:0 11px}
    }
    @media (prefers-reduced-motion:reduce){*{animation:none!important}.go:active{transform:none}}
  </style>
  <div class="hero">
    <div class="clock" role="timer" aria-label="Uhrzeit"></div>
    <div class="date"></div>
    <form>
      <ha-icon icon="mdi:creation" aria-hidden="true"></ha-icon>
      <input aria-label="Befehl" autocomplete="off" enterkeyhint="send">
      <button type="button" class="go"><ha-icon aria-hidden="true"></ha-icon></button>
    </form>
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
      this._question = find('.question');
      this._answer = find('.answer');
      this._status = find('.status');
      this._items = [];
      this._run = null;

      this._input.addEventListener('input', () => this._renderInput());
      this._go.addEventListener('click', () => {
        if (!this._submit() && !this._run) this._sendVoice();
      });
      // Enter in the field; it never starts the microphone.
      find('form').addEventListener('submit', (event) => {
        event.preventDefault();
        this._submit();
      });
      this._onHidden = () => {
        // While the permission prompt is open there is no stream yet; _openMicrophone checks again.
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
      const listening = recording && !!run.live;
      const send = !recording && !!this._input.value.trim();
      let placeholder = 'Was soll ich tun?';
      if (recording) placeholder = listening ? 'Ich höre zu …' : 'Mikrofon startet …';
      else if (run) placeholder = 'Einen Moment …';
      let label = send ? 'Senden' : 'Sprachbefehl';
      if (recording) label = 'Aufnahme beenden';

      this._hero.classList.toggle('listen', listening);
      this._hero.classList.toggle('send', send);
      this._input.placeholder = placeholder;
      this._input.readOnly = recording;
      this._go.setAttribute('aria-label', label);
      this._go.setAttribute('aria-disabled', String(!!run && !recording));
      this._go.firstElementChild.setAttribute('icon', send ? 'mdi:arrow-up' : 'mdi:microphone');
    }

    // `null` hides a bubble, '' shows it as waiting.
    _show(question, answer, error = false) {
      for (const [node, text] of [[this._question, question], [this._answer, answer]]) {
        node.hidden = text === null;
        node.classList.toggle('wait', text === '');
        node.textContent = text || '…';
      }
      this._answer.classList.toggle('error', error);
    }

    // Ends a recording or sends the text. Returns whether there was something to do.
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
      const run = this._begin({ recording: true, chunks: [] });
      this._show(null, null);
      this._renderInput();
      try {
        await this._openMicrophone(run);
      } catch (error) {
        this._release(run);
        this._fail(run, error?.name);
        return;
      }
      if (run !== this._run || document.hidden) {
        this._finish(run);
        return;
      }
      run.live = true;
      this._keepAlive(run);
      this._renderInput();
      this._start(run, { start_stage: 'stt', input: { sample_rate: run.context.sampleRate } });
    }

    async _openMicrophone(run) {
      // Before the first await: iOS only starts audio from within the tap.
      run.context = new AudioContext({ sampleRate: 16000 });
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      run.stream = stream;
      if (run !== this._run) return;
      let source;
      try {
        source = run.context.createMediaStreamSource(stream);
      } catch {
        // Firefox cannot resample a microphone; HA converts other rates to 16 kHz.
        run.context.close();
        run.context = new AudioContext();
        source = run.context.createMediaStreamSource(stream);
      }
      const url = URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' }));
      try {
        await run.context.audioWorklet.addModule(url);
      } finally {
        URL.revokeObjectURL(url);
      }
      if (run !== this._run) return;
      const recorder = new AudioWorkletNode(run.context, 'assist-hero-recorder');
      recorder.port.onmessage = ({ data }) => {
        if (!run.recording) return;
        if (run.streaming) this._sendAudio(run, data);
        else run.chunks.push(data);
      };
      source.connect(recorder);
      await run.context.resume();
    }

    _release(run) {
      run.recording = false;
      run.stream?.getTracks().forEach((track) => track.stop());
      run.stream = null;
      if (run.context && run.context.state !== 'closed') run.context.close();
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
