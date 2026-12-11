import type { ReportReason, ReportStatus } from '@omni/shared';

export const REASON_LABELS: Record<ReportReason, { label: string; description: string }> = {
  spam: { label: 'Spam', description: 'Unwanted ads, scams-for-clicks, repeated messages.' },
  harassment: { label: 'Harassment or bullying', description: 'Targeting someone with abuse or threats.' },
  hate: { label: 'Hate', description: 'Attacks on people for who they are.' },
  violence: { label: 'Violence or threats', description: 'Threats of harm, or glorifying violence.' },
  self_harm: { label: 'Self-harm', description: 'Someone may be at risk of hurting themselves.' },
  sexual_content: { label: 'Sexual content', description: 'Unwanted or non-consensual sexual material.' },
  child_safety: { label: 'Child safety', description: 'Anything that sexualises or endangers a minor.' },
  impersonation: { label: 'Impersonation', description: 'Pretending to be someone else.' },
  scam: { label: 'Scam or fraud', description: 'Phishing, fake giveaways, stealing accounts.' },
  other: { label: 'Something else', description: 'Tell us what’s wrong below.' },
};

export const REPORT_STATUS_LABEL: Record<ReportStatus, string> = {
  open: 'Waiting for review',
  actioned: 'Action taken',
  dismissed: 'Reviewed, no action',
};
