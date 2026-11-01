/** Tokens prevent a late cancelled request from releasing a newer acquisition. */
export function createTitlePreparationLock() {
  let sequence = 0, current: {key:string;token:number;cancel:()=>void} | null = null;
  return {
    get active() {return current?.key || null;},
    claim(key: string, cancel: () => void) {if (current) return null;const token = ++sequence;current = {key,token,cancel};return token;},
    release(token: number) {if (current?.token !== token) return false;current = null;return true;},
    cancel() {current?.cancel();},
  };
}
