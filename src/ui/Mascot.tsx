export type MascotPose = 'idle' | 'wave' | 'search' | 'sleep' | 'shrug' | 'carry';

/**
 * Placeholder yeti until the modelled one arrives. It never speaks: put words next to it, not in its mouth.
 * Replace the inside of this component only; `pose` and `size` are the contract.
 */
export function Mascot({ pose = 'idle', size = 160 }: { pose?: MascotPose; size?: number }) {
  const lids = pose === 'sleep' ? 1 : 0.45;
  const look = pose === 'search' ? 5 : pose === 'shrug' ? -4 : 0;
  const arm = { idle: [70, 70], wave: [70, -50], search: [70, 20], sleep: [80, 80], shrug: [30, 30], carry: [40, 40] }[pose];
  return (
    <svg viewBox="0 0 200 200" width={size} height={size} aria-hidden="true" data-pose={pose} style={{ display: 'block', maxWidth: '100%' }}>
      <g stroke="#C9D8E8" strokeWidth="26" strokeLinecap="round">
        <path d="M52 118l-34 0" transform={`rotate(${-arm[0]!} 52 118)`} />
        <path d="M148 118l34 0" transform={`rotate(${arm[1]!} 148 118)`} />
      </g>
      <path d="M62 34q-16-4-18-22 16 0 26 14zM138 34q16-4 18-22-16 0-26 14z" fill="#8A6F5A" />
      <path d="M100 18c40 0 58 30 58 74v72q0 20-18 20-12 0-16-10-6 10-24 10t-24-10q-4 10-16 10-18 0-18-20V92c0-44 18-74 58-74z" fill="#EAF2FA" />
      <path d="M100 52c26 0 38 14 38 32s-14 32-38 32-38-14-38-32 12-32 38-32z" fill="#9DB4CC" />
      <g>
        <circle cx="83" cy="80" r="11" fill="#fff" />
        <circle cx="117" cy="80" r="11" fill="#fff" />
        <circle cx={83 + look} cy="82" r="5" fill="#1B2136" />
        <circle cx={117 + look} cy="82" r="5" fill="#1B2136" />
        <path d={`M71 68h24v${lids * 24}H71zM105 68h24v${lids * 24}h-24z`} fill="#8CA5BF" />
      </g>
      <path d="M88 101h24" stroke="#1B2136" strokeWidth="4" strokeLinecap="round" />
      <path d="M92 102l3 7 3-7zM102 102l3 7 3-7z" fill="#fff" />
    </svg>
  );
}
