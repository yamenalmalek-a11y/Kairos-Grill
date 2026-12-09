import firebaseRulesPlugin from '@firebase/eslint-plugin-security-rules';

export default [
  {
    ignores: ['dist/**/*', 'node_modules/**/*', 'android-pos/**/*'],
  },
  firebaseRulesPlugin.configs['flat/recommended'],
];
