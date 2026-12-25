import type { ExpoSpeechRecognitionErrorCode, ExpoSpeechRecognitionModule } from 'expo-speech-recognition';

export type MicPermission = 'granted' | 'ask' | 'blocked';
/** Why listening ended without the person asking for it. No problem means the phone simply stopped. */
export type SpeechProblem = 'permission' | 'unavailable' | 'language' | 'network' | 'microphone';

export type SpeechEvents = {
  /** The microphone is open: words said from now on are heard. */
  ready(): void;
  /** The microphone closed again while another way of listening is tried. `ready` follows. */
  starting(): void;
  /** Everything heard so far. `guess` may still change; `sure` will not. */
  heard(sure: string, guess: string): void;
  /** How loud it is, from 0 to 1. */
  level(value: number): void;
  /** Called once, when listening is over. Never after `cancel`. */
  done(problem?: SpeechProblem): void;
};
export type SpeechSession = {
  /** Stops listening; the last words and `done` still follow. */
  stop(): void;
  /** Ends at once. Nothing is reported after this, however late the phone answers. */
  cancel(): void;
};
export interface Speech {
  available(): boolean;
  permission(): Promise<MicPermission>;
  request(): Promise<MicPermission>;
  listen(events: SpeechEvents): SpeechSession;
}

export type NativeSpeech = Pick<typeof ExpoSpeechRecognitionModule, 'addListener' | 'start' | 'stop' | 'abort'
  | 'getPermissionsAsync' | 'requestPermissionsAsync' | 'isRecognitionAvailable' | 'supportsOnDeviceRecognition' | 'getSupportedLocales'>;
export type Phone = { os: string; version: number; language: () => string };

/** The phone's language as the recognisers name it: "en-US-u-fw-mon" and "en_US" are "en-US", "zh-Hans-CN" is "zh-CN". */
export function speechLanguage(value: string): string {
  const [language = 'en', ...rest] = value.replace(/_/g, '-').replace(/-[ux]-.*$/i, '').split('-');
  const region = rest.find(part => /^(?:[a-z]{2}|\d{3})$/i.test(part));
  return [language.toLowerCase(), ...(region ? [region.toUpperCase()] : [])].join('-');
}

export const joinWords = (...parts: string[]) => parts.map(part => part.trim()).filter(Boolean).join(' ');

/** Android also sends this code, which the package's types leave out. */
type ErrorCode = ExpoSpeechRecognitionErrorCode | 'too-many-requests';
const PROBLEMS: Partial<Record<ErrorCode, SpeechProblem>> = {
  'not-allowed': 'permission', 'service-not-allowed': 'unavailable', 'language-not-supported': 'language', network: 'network',
  'too-many-requests': 'network', 'audio-capture': 'microphone', interrupted: 'microphone', busy: 'microphone', client: 'microphone', unknown: 'microphone',
};
/** Failures of the offline model that the phone's usual service may not share. */
const OFFLINE_ONLY = new Set<ErrorCode | undefined>(
  ['language-not-supported', 'service-not-allowed', 'client', 'unknown', 'busy', 'too-many-requests']);
/** How long to wait for the phone to finish after a stop, and for its old session to end before a new one. */
const FINISH_MS = 2500, SETTLE_MS = 1000;
/** How long the microphone may take to open, and how long a cancelled start may still open it on iOS. */
const READY_MS = 8000, LATE_MS = 300;

const within = <T>(work: Promise<T>, ms: number, fallback: T) => new Promise<T>(resolve => {
  const timer = setTimeout(() => resolve(fallback), ms);
  void work.catch(() => fallback).then(value => { clearTimeout(timer); resolve(value); });
});

/**
 * Speech recognition behind the few calls the canvas review needs. `native` is null when this build or phone
 * has no recogniser. Audio is never recorded to a file: `recordingOptions` stays unset.
 */
export function createSpeech(native: NativeSpeech | null, phone: Phone): Speech {
  // The module's events carry no session, so a new session waits until the last one has ended.
  let settled: Promise<unknown> = Promise.resolve();
  let forgetLate = () => {};
  /** Whether each language is installed on the device, once the phone has really answered. */
  const installed = new Map<string, boolean>();
  // Before Android 13 the phone's service opens the microphone itself, some time after `audiostart`.
  const ownsMicrophone = phone.os !== 'android' || phone.version >= 33;

  const permission = (reply: { granted: boolean; canAskAgain: boolean }): MicPermission =>
    reply.granted ? 'granted' : reply.canAskAgain ? 'ask' : 'blocked';

  async function onDevice(language: string): Promise<boolean> {
    if (!native?.supportsOnDeviceRecognition()) return false;
    if (phone.os !== 'android') return true;
    const known = installed.get(language);
    if (known !== undefined) return known;
    // Android refuses to start on the device unless this language's model is installed.
    const answer = native.getSupportedLocales({}).then(({ installedLocales }) => {
      const found = installedLocales.some(locale => speechLanguage(locale) === language);
      installed.set(language, found);
      return found;
    });
    return within(answer, 1500, false);
  }

  function listen(events: SpeechEvents): SpeechSession {
    if (!native) { events.done('unavailable'); return { stop() {}, cancel() {} }; }
    const module = native;
    let sure = '', guess = '', over = false, started = false, open = false, local = false;
    let error: ErrorCode | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined, limit: ReturnType<typeof setTimeout> | undefined;
    let ended = () => {};
    let listeners: { remove(): void }[] = [];

    function finish(why?: SpeechProblem) {
      if (over) return;
      over = true;
      clearTimeout(timer);
      clearTimeout(limit);
      events.done(why);
    }
    const problem = () => error && PROBLEMS[error];
    function ready() {
      if (open) return;
      open = true;
      clearTimeout(limit);
      if (!over) events.ready();
    }
    /** Ends a start that never opens the microphone and never fails either. */
    function expectReady() {
      clearTimeout(limit);
      limit = setTimeout(() => { finish('network'); abort(); }, READY_MS);
    }
    /** iOS can report the end of a cancelled start and open the microphone after it. Closes it again. */
    function closeLate(free: () => void) {
      const wait = setTimeout(free, LATE_MS);
      const late = module.addListener('audiostart', () => {
        late.remove();
        clearTimeout(wait);
        settled = new Promise<void>(resolve => {
          const end = module.addListener('end', () => { end.remove(); free(); resolve(); });
        });
        try { module.abort(); } catch { free(); }
      });
      forgetLate = () => late.remove();
    }
    function start(useDevice: boolean) {
      local = useDevice;
      started = true;
      open = false;
      error = undefined;
      forgetLate();
      const language = speechLanguage(phone.language());
      settled = new Promise<void>(resolve => { ended = resolve; });
      const mine = ended;
      const attempt = [
        module.addListener(ownsMicrophone ? 'audiostart' : 'start', ready),
        module.addListener('result', event => {
          const text = event.results[0]?.transcript ?? '';
          if (over || !text.trim()) return;
          ready();
          if (event.isFinal) { sure = joinWords(sure, text); guess = ''; } else guess = text.trim();
          events.heard(sure, guess);
        }),
        module.addListener('volumechange', event => { if (!over) events.level(Math.min(1, Math.max(0, (event.value + 2) / 12))); }),
        module.addListener('error', event => { if (event.error !== 'aborted') error = event.error; }),
        module.addListener('end', () => {
          attempt.forEach(listener => listener.remove());
          started = false;
          if (over && !open && phone.os === 'ios') closeLate(mine);
          else mine();
          if (over) return;
          // The offline model can fail although the phone lists it; the phone's usual service may still work.
          if (local && !sure && !guess && !timer && OFFLINE_ONLY.has(error)) {
            events.starting();
            expectReady();
            void next(false);
          } else finish(problem());
        }),
      ];
      listeners = attempt;
      try {
        module.start({
          lang: language, interimResults: true, maxAlternatives: 1,
          // Before Android 13 the phone decides when to stop, usually at the first pause.
          continuous: ownsMicrophone,
          requiresOnDeviceRecognition: useDevice, addsPunctuation: phone.os !== 'android' || useDevice,
          iosTaskHint: 'dictation', volumeChangeEventOptions: { enabled: true, intervalMillis: 120 },
        });
      } catch {
        started = false;
        attempt.forEach(listener => listener.remove());
        mine();
        finish('unavailable');
      }
    }
    async function next(useDevice: boolean | null) {
      const device = useDevice ?? await onDevice(speechLanguage(phone.language())).catch(() => false);
      await within(settled, SETTLE_MS, undefined);
      if (!over) start(device);
    }
    /** Drops the native session. Its own `end` still removes its listeners, or the wait before a new one does. */
    function abort() {
      if (!started) return;
      const late = listeners;
      void within(settled, SETTLE_MS, undefined).then(() => late.forEach(listener => listener.remove()));
      try { module.abort(); } catch { ended(); }
    }
    expectReady();
    void next(null);
    return {
      stop() {
        if (over || timer) return;
        if (!started) { finish(); return; }
        timer = setTimeout(() => { finish(problem()); abort(); }, FINISH_MS);
        try { module.stop(); } catch { finish(problem()); abort(); }
      },
      cancel() {
        if (over) return;
        over = true;
        clearTimeout(timer);
        clearTimeout(limit);
        abort();
      },
    };
  }

  return {
    available: () => { try { return !!native?.isRecognitionAvailable(); } catch { return false; } },
    permission: async () => native ? permission(await native.getPermissionsAsync()) : 'blocked',
    request: async () => native ? permission(await native.requestPermissionsAsync()) : 'blocked',
    listen,
  };
}
