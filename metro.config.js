const { getDefaultConfig } = require('expo/metro-config');

/** @type {import('expo/metro-config').MetroConfig} */
const config = getDefaultConfig(__dirname);

// Ensure SQLite WASM binaries are bundled for Expo Web.
if (!config.resolver.assetExts.includes('wasm')) {
  config.resolver.assetExts.push('wasm');
}

// Defer module evaluation until first use for faster cold startup & lower memory.
config.transformer = config.transformer || {};
const prevGetTransformOptions = config.transformer.getTransformOptions;
config.transformer.getTransformOptions = async (entryPoints, options, getDependenciesOf) => {
  const base = prevGetTransformOptions
    ? await prevGetTransformOptions(entryPoints, options, getDependenciesOf)
    : {};
  return {
    ...base,
    transform: {
      ...(base.transform || {}),
      experimentalImportSupport: false,
      inlineRequires: true,
    },
  };
};

// Enable COOP / COEP headers in Metro dev server so SharedArrayBuffer works for expo-sqlite on web.
config.server = config.server || {};
const previousEnhance = config.server.enhanceMiddleware;
config.server.enhanceMiddleware = (metroMiddleware, metroServer) => {
  const middleware = previousEnhance
    ? previousEnhance(metroMiddleware, metroServer)
    : metroMiddleware;

  return (req, res, next) => {
    res.setHeader('Cross-Origin-Embedder-Policy', 'credentialless');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()');
    return middleware(req, res, next);
  };
};

module.exports = config;
