/**
 * The Novi icon, drawn inline so it stays crisp at any size, needs no network
 * request, and inherits the brand gradient from one place. `id` must be unique
 * per rendered instance because SVG gradient ids are document-global.
 */
export function NoviMark({ size = 26, id = "novi-mark" }: { size?: number; id?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" fill="none" role="img" aria-label="Novi" focusable="false">
      <defs>
        <linearGradient id={`${id}-frame`} x1="6" y1="10" x2="40" y2="44" gradientUnits="userSpaceOnUse">
          <stop stopColor="#cbcdf6" />
          <stop offset="1" stopColor="#6081ee" />
        </linearGradient>
        <linearGradient id={`${id}-play`} x1="18" y1="16" x2="34" y2="34" gradientUnits="userSpaceOnUse">
          <stop stopColor="#c3c8f5" />
          <stop offset="1" stopColor="#7d92ef" />
        </linearGradient>
      </defs>
      <path d="M31 8H15a7 7 0 0 0-7 7v18a7 7 0 0 0 7 7h18a7 7 0 0 0 7-7V19" stroke={`url(#${id}-frame)`} strokeWidth="3.2" strokeLinecap="round" />
      <path d="M20.5 17.4c0-1.1 1.2-1.8 2.2-1.2l10.4 6.6a1.4 1.4 0 0 1 0 2.4l-10.4 6.6c-1 .6-2.2-.1-2.2-1.2z" fill={`url(#${id}-play)`} />
      <path d="M38.5 4.5c.5 2.2 1.3 3 3.5 3.5-2.2.5-3 1.3-3.5 3.5-.5-2.2-1.3-3-3.5-3.5 2.2-.5 3-1.3 3.5-3.5Z" fill="#dcdefa" />
      <circle cx="43.2" cy="12.6" r="1.5" fill="#b9bff4" />
      <circle cx="38.4" cy="14.6" r="1" fill="#b9bff4" />
      <circle cx="37.6" cy="20.4" r="1.4" fill="#8f9df0" />
    </svg>
  );
}

/** The header lockup: the mark beside the wordmark, as the logo presents it. */
export function NoviWordmark({ size = 26, id = "novi-lockup" }: { size?: number; id?: string }) {
  return <><NoviMark size={size} id={id} /><span>NOVI</span></>;
}
