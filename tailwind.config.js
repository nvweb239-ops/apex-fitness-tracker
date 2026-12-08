/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'sans-serif']
      },
      colors: {
        iron: {
          bg: '#0B0B0D',
          surface: '#151518',
          card: '#202024',
          border: '#303036',
          accent: '#FF3030',
          accentHover: '#E52323',
          muted: '#A0A0A5'
        }
      }
    }
  },
  plugins: []
};
  
