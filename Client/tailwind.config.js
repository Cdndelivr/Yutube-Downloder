/** @type {import('tailwindcss').Config} */
export default {
    content: [
      "./index.html",
      "./src/**/*.{js,ts,jsx,tsx}",
    ],
    darkMode: "class",
    theme: {
      extend: {
        colors: {
            "primary": "#f20d0d",
            "background-light": "#f8f5f5",
            "background-dark": "#221010",
            "neutral-dark": "#120808", // Added missing color from active_downloads_manager
            "neutral-border": "#3a1a1a", // Added missing color from active_downloads_manager
            "gold": "#FFD700", // Added from video_download_options
        },
        fontFamily: {
            "display": ["Inter", "sans-serif"]
        },
        borderRadius: {
            "DEFAULT": "0.25rem",
            "lg": "0.5rem",
            "xl": "0.75rem",
        },
      },
    },
    plugins: [],
  }
