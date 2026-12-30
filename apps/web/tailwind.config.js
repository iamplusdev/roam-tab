/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  darkMode: 'class',
  // 触摸设备上没有真正的悬停：hover: 样式只在支持悬停的设备上生效，避免点按后状态“粘住”
  future: {
    hoverOnlyWhenSupported: true,
  },
  theme: {
    extend: {
      fontFamily: {
        sans: [
          'Inter',
          'Segoe UI Variable Text',
          'Segoe UI',
          'system-ui',
          '-apple-system',
          'PingFang SC',
          'Microsoft YaHei UI',
          'Microsoft YaHei',
          'sans-serif',
        ],
      },
      colors: {
        accent: 'var(--accent, #2f7cf6)',
        'accent-soft': 'var(--accent-soft, rgba(47,124,246,0.12))',
        'accent-ring': 'var(--accent-ring, rgba(47,124,246,0.24))',
      },
    },
  },
  plugins: [],
};
