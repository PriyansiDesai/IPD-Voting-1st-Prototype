import type { Config } from 'tailwindcss';

// QuantumVote design tokens — see docs/MASTER_PLAN.md §14.9.
// Yellow is the primary accent; orange is reserved for alerts/errors/aborts.
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        bg: '#0A0A0A',
        surface: { DEFAULT: '#161616', 2: '#1F1F1F', 3: '#2A2A2A' },
        line: '#2A2A2A',
        ink: { DEFAULT: '#F5F5F5', muted: '#8A8A8A', faint: '#5C5C5C' },
        accent: { DEFAULT: '#FFD02B', hover: '#FFDB5C', ink: '#0A0A0A' },
        alert: { DEFAULT: '#F2491B', soft: '#F2491B26' },
        success: { DEFAULT: '#3DDC84', soft: '#3DDC8426' },
        info: '#1E6BFF',
      },
      fontFamily: {
        sans: ['Inter', 'ui-sans-serif', 'system-ui', 'sans-serif'],
      },
      borderRadius: {
        card: '24px',
        tile: '16px',
      },
      backgroundImage: {
        stripes:
          'repeating-linear-gradient(135deg, rgba(255,255,255,0.07) 0 2px, transparent 2px 7px)',
      },
    },
  },
  plugins: [],
} satisfies Config;
