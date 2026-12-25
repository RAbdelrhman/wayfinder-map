import { requireOptionalNativeModule } from 'expo';
import { Platform, Settings } from 'react-native';
import { createSpeech, type NativeSpeech } from './speech';

function language(): string {
  // iOS limits Intl to the languages the app is translated into, so ask for the phone's own list.
  if (Platform.OS === 'ios') {
    const languages: unknown = Settings.get('AppleLanguages');
    if (Array.isArray(languages) && typeof languages[0] === 'string') return languages[0];
  }
  return Intl.DateTimeFormat().resolvedOptions().locale;
}

// Importing expo-speech-recognition itself throws in a build made before the package was added.
export const phoneSpeech = createSpeech(requireOptionalNativeModule<NativeSpeech>('ExpoSpeechRecognition'),
  { os: Platform.OS, version: Number(Platform.Version), language });
