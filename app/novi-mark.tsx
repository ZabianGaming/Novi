/** External SVG keeps brand paths and gradients outside page color overrides. */
export function NoviMark({ size = 26, id = "novi-mark" }: { size?: number; id?: string }) {
  return <img data-novi-brand-artwork="" id={id} src="/novi-mark.svg" width={size} height={size} alt="Novi" draggable={false} />;
}

/** Keep the existing header/login layout and typography around the fixed artwork. */
export function NoviWordmark({ size = 26, id = "novi-lockup" }: { size?: number; id?: string }) {
  return <><NoviMark size={size} id={id} /><span data-novi-brand-wordmark="">NOVI</span></>;
}
