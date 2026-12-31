/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        canvas: {
          bg: '#0b0f14',
          surface: '#121821',
          elevated: '#19222e',
          border: '#263242',
        },
        laser: {
          green: '#22c55e',
          yellow: '#facc15',
          magenta: '#ec4899',
          cyan: '#38bdf8',
        },
      },
    },
  },
  plugins: [],
};
