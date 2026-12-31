// The Mac window leaves "Safari" out of its name. The editor component looks for that word, and without it
// skips the code that selects images and tables on a click.
if (/AppleWebKit/.test(navigator.userAgent) && !/Safari/.test(navigator.userAgent)) {
  const name = `${navigator.userAgent} Version/16.0 Safari/605.1.15`;
  Object.defineProperty(navigator, 'userAgent', { get: () => name });
}
