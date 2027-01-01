export const optionalFeatures = {
  weight: 'Weight tracking', targets: 'Targets', scoring: 'Scoring',
  ai_food_photo: 'AI food photo analysis', ai_weekly_insights: 'AI insights',
  medication_journal: 'Medication journaling', sensitive_coaching_sharing: 'Sensitive coaching sharing',
} as const;
export type OptionalFeature = keyof typeof optionalFeatures;
export const validFeature = (v: unknown): v is OptionalFeature =>
  typeof v === 'string' && Object.prototype.hasOwnProperty.call(optionalFeatures, v);
type Notice = {feature: OptionalFeature; documentId: string; generation: string; version: string; notice: string; digest: string; consentCurrent: boolean; available: false};
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isNotice = (v: unknown): v is Notice => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const n = v as Record<string, unknown>;
  return validFeature(n.feature) && typeof n.documentId === 'string' && uuid.test(n.documentId)
    && typeof n.generation === 'string' && uuid.test(n.generation) && typeof n.version === 'string'
    && n.version.length > 0 && n.version.length <= 80 && typeof n.notice === 'string' && n.notice.length > 0 && n.notice.length <= 20000
    && typeof n.digest === 'string' && /^[0-9a-f]{64}$/.test(n.digest) && typeof n.consentCurrent === 'boolean' && n.available === false;
};
export function parseOptionalNotices(value: unknown): Notice[] | null {
  if (!Array.isArray(value) || value.length > Object.keys(optionalFeatures).length || !value.every(isNotice)) return null;
  if (new Set(value.map(v => v.feature)).size !== value.length) return null;
  return value;
}
