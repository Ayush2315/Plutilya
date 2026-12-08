module.exports = ({ config }) => {
  if (process.env.EXPO_PUBLIC_PLUTILYA_STAGING !== '1') return config;

  return {
    ...config,
    name: 'Plutilya Beta',
    scheme: 'plutilya-beta',
    android: { ...config.android, package: 'com.plutilya.app.beta' },
    ios: { ...config.ios, bundleIdentifier: 'com.plutilya.app.beta' },
  };
};
