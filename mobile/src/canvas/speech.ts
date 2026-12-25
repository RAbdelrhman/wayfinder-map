import type { ExpoSpeechRecognitionErrorCode, ExpoSpeechRecognitionModule } from 'expo-speech-recognition';

export type MicPermission = 'granted' | 'ask' | 'blocked';
/** Why listening ended without the person asking for it. No problem means the phone simply stopped. */
export type SpeechProblem = 'permission' | 'unavailable' | 'language' | 'network' | 'microphone';

export type SpeechEvents = {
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

const PROBLEMS: Partial<Record<ExpoSpeechRecognitionErrorCode, SpeechProblem>> = {
  'not-allowed': 'permission', 'service-not-allowed': 'unavailable', 'language-not-supported': 'language', network: 'network',
  'audio-capture': 'microphone', interrupted: 'microphone', busy: 'microphone', client: 'microphone', unknown: 'microphone',
};
/** How long to wait for the phone to finish after a stop, and for its old session to end before a new one. */
const FINISH_MS = 2500, SETTLE_MS = 1000;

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

  const permission = (reply: { granted: boolean; canAskAgain: boolean }): MicPermission =>
    reply.granted ? 'granted' : reply.canAskAgain ? 'ask' : 'blocked';

  async function onDevice(language: string): Promise<boolean> {
    if (!native?.supportsOnDeviceRecognition()) return false;
    if (phone.os !== 'android') return true;
    // Android refuses to start on the device unless this language's model is installed.
    const { installedLocales } = await within(native.getSupportedLocales({}), 1500, { locales: [], installedLocales: [] });
    return installedLocales.some(locale => speechLanguage(locale) === language);
  }

  function listen(events: SpeechEvents): SpeechSession {
    if (!native) { events.done('unavailable'); return { stop() {}, cancel() {} }; }
    const module = native;
    let sure = '', guess = '', over = false, started = false, local = false;
    let problem: SpeechProblem | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let ended = () => {};
    let listeners: { remove(): void }[] = [];

    function finish(why?: SpeechProblem) {
      if (over) return;
      over = true;
      clearTimeout(timer);
      events.done(why);
    }
    function start(useDevice: boolean) {
      local = useDevice;
      started = true;
      problem = undefined;
      const language = speechLanguage(phone.language());
      settled = new Promise<void>(resolve => { ended = resolve; });
      const mine = ended;
      const attempt = [
        module.addListener('result', event => {
          const text = event.results[0]?.transcript ?? '';
          if (over || !text.trim()) return;
          if (event.isFinal) { sure = joinWords(sure, text); guess = ''; } else guess = text.trim();
          events.heard(sure, guess);
        }),
        module.addListener('volumechange', event => { if (!over) events.level(Math.min(1, Math.max(0, (event.value + 2) / 12))); }),
        module.addListener('error', event => { if (event.error !== 'aborted') problem = PROBLEMS[event.error]; }),
        module.addListener('end', () => {
          attempt.forEach(listener => listener.remove());
          mine();
          if (over) return;
          // The offline model can be missing although the phone lists it; the phone's usual service may still work.
          if (local && !sure && !guess && (problem === 'language' || problem === 'unavailable')) void next(false);
          else finish(problem);
        }),
      ];
      listeners = attempt;
      try {
        module.start({
          lang: language, interimResults: true, maxAlternatives: 1,
          // Before Android 13 the phone decides when to stop, usually at the first pause.
          continuous: phone.os !== 'android' || phone.version >= 33,
          requiresOnDeviceRecognition: useDevice, addsPunctuation: phone.os !== 'android' || useDevice,
          iosTaskHint: 'dictation', volumeChangeEventOptions: { enabled: true, intervalMillis: 120 },
        });
      } catch {
        attempt.forEach(listener => listener.remove());
        mine();
        finish('unavailable');
      }
    }
    async function next(useDevice: boolean | null) {
      await within(settled, SETTLE_MS, undefined);
      const device = useDevice ?? await onDevice(speechLanguage(phone.language())).catch(() => false);
      if (!over) start(device);
    }
    /** Drops the native session. Its own `end` still removes its listeners, or the wait before a new one does. */
    function abort() {
      if (!started) return;
      const late = listeners;
      void within(settled, SETTLE_MS, undefined).then(() => late.forEach(listener => listener.remove()));
      try { module.abort(); } catch { ended(); }
    }
    void next(null);
    return {
      stop() {
        if (over || timer) return;
        if (!started) { finish(); return; }
        timer = setTimeout(() => { finish(problem); abort(); }, FINISH_MS);
        try { module.stop(); } catch { finish(problem); abort(); }
      },
      cancel() {
        if (over) return;
        over = true;
        clearTimeout(timer);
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
