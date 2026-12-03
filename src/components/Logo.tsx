/** SkyBrief mark: an airliner whose wings and tail are a phoenix's feathers and flames. */
export function Logo({ size = 24 }: { size?: number }) {
  return (
    <svg viewBox="0 0 64 64" width={size} height={size} aria-hidden>
      <defs>
    <linearGradient id="sbw" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stopColor="#8ff8e6"/>
      <stop offset="0.5" stopColor="#36e3c4"/>
      <stop offset="1" stopColor="#2a8fe0"/>
    </linearGradient>
    <linearGradient id="sbf" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stopColor="#36e3c4"/>
      <stop offset="0.55" stopColor="#4cc3ff"/>
      <stop offset="1" stopColor="#b58cff" stopOpacity="0.1"/>
    </linearGradient>
    <linearGradient id="sbb" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stopColor="#ffffff"/>
      <stop offset="1" stopColor="#9ff2e4"/>
    </linearGradient>
  </defs>
  <path fill="url(#sbf)" d="M30.2 42 C29.4 48 26.5 51 22.5 54 C25.5 54.5 27.6 53.8 29.2 52.2 C28.6 56 26.8 59 24.5 62 C28.6 60.5 31 57.5 32 53.5 C33 57.5 35.4 60.5 39.5 62 C37.2 59 35.4 56 34.8 52.2 C36.4 53.8 38.5 54.5 41.5 54 C37.5 51 34.6 48 33.8 42 Z"/>
  <path fill="url(#sbw)" d="M30 19.5 C24 15 15 13 3 6.5 C5.5 10.5 7.5 13 9.5 15 L7.6 16.4 C10 18.6 12.5 20 15 21 L13.6 23 C16.4 24.4 19 25.2 21.2 25.6 L20.6 28 C23.4 28.6 26 28.6 28 28.4 L30 31 Z"/>
  <path fill="url(#sbw)" d="M34 19.5 C40 15 49 13 61 6.5 C58.5 10.5 56.5 13 54.5 15 L56.4 16.4 C54 18.6 51.5 20 49 21 L50.4 23 C47.6 24.4 45 25.2 42.8 25.6 L43.4 28 C40.6 28.6 38 28.6 36 28.4 L34 31 Z"/>
  <path fill="url(#sbw)" d="M30 37 C27.5 39 25 40.5 22 42.5 L23 44 L30 41.5 Z"/>
  <path fill="url(#sbw)" d="M34 37 C36.5 39 39 40.5 42 42.5 L41 44 L34 41.5 Z"/>
  <path fill="url(#sbb)" d="M32 2 C33.6 3.5 34.4 6 34.4 9 L34.4 42.5 C34.4 44.2 33.3 45.2 32 45.2 C30.7 45.2 29.6 44.2 29.6 42.5 L29.6 9 C29.6 6 30.4 3.5 32 2 Z"/>
  <path fill="#36e3c4" d="M32 9.5 C31.2 8 31.3 6.8 32 5.8 C32.7 6.8 32.8 8 32 9.5 Z" opacity="0.9"/>
    </svg>
  );
}
