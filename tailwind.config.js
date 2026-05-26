/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    './src/index.html',
    './src/**/*.{ts,tsx}',
  ],
  theme: {
    extend: {
      colors: {
        'bg-primary': '#0a0a0a',
        'bg-secondary': '#141414',
        'bg-tertiary': '#1e1e1e',
        'bg-hover': '#2a2a2a',
        'border-primary': '#2e2e2e',
        'border-secondary': '#3e3e3e',
        'text-primary': '#e8e8e8',
        'text-secondary': '#a0a0a0',
        'text-muted': '#6b6b6b',
        accent: '#3b82f6',
        'accent-hover': '#2563eb',
        success: '#22c55e',
        danger: '#ef4444',
        warning: '#f59e0b',
      },
    },
  },
  plugins: [],
};
