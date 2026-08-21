export interface EnrollmentConfiguration {
  accessCode: string | null;
  resendApiKey: string | null;
  resendFrom: string;
  configured: boolean;
}

export function getEnrollmentConfiguration(): EnrollmentConfiguration {
  const accessCode = secret(process.env.NOVI_SERVER_ACCESS_CODE, 10);
  const resendApiKey = secret(process.env.RESEND_API_KEY, 12);
  const configuredFrom = process.env.RESEND_FROM_EMAIL?.trim();
  const resendFrom = configuredFrom && configuredFrom.length <= 200 ? configuredFrom : "Novi <onboarding@resend.dev>";
  return { accessCode, resendApiKey, resendFrom, configured: Boolean(accessCode && resendApiKey) };
}

export async function validServerAccessCode(candidate: string) {
  const expected = getEnrollmentConfiguration().accessCode;
  if (!expected || candidate.length > 128) return false;
  const encoder = new TextEncoder();
  const [left, right] = await Promise.all([crypto.subtle.digest("SHA-256", encoder.encode(candidate)), crypto.subtle.digest("SHA-256", encoder.encode(expected))]);
  const a = new Uint8Array(left); const b = new Uint8Array(right); let difference = a.length ^ b.length;
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) difference |= (a[index] || 0) ^ (b[index] || 0);
  return difference === 0;
}

function secret(value: string | undefined, minimum: number) { const clean = value?.trim(); return clean && clean.length >= minimum ? clean : null; }
