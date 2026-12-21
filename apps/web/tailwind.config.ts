import type { Config } from "tailwindcss";

const config: Config = {
  darkMode: ["class"],
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      fontFamily: {
        sans: ["var(--font-inter)", "system-ui", "sans-serif"],
      },
      colors: {
        brand: {
          slate: "var(--brand-slate)",
          "slate-hover": "var(--brand-slate-hover)",
          "slate-active": "var(--brand-slate-active)",
          orange: "var(--brand-orange)",
          "orange-hover": "var(--brand-orange-hover)",
          "orange-active": "var(--brand-orange-active)",
          cream: "var(--brand-cream)",
          "cream-subtle": "var(--brand-cream-subtle)",
        },
        surface: {
          app: "var(--bg-app)",
          primary: "var(--surface-primary)",
          secondary: "var(--surface-secondary)",
          card: "var(--surface-card)",
          sidebar: "var(--surface-sidebar)",
          border: "var(--border-default)",
          "border-strong": "var(--border-strong)",
          divider: "var(--divider-subtle)",
        },
        ink: {
          primary: "var(--text-primary)",
          secondary: "var(--text-secondary)",
          muted: "var(--text-muted)",
          "on-dark": "var(--text-on-dark)",
          "on-accent": "var(--text-on-accent)",
          accent: "var(--text-accent)",
        },
        action: {
          "disabled-bg": "var(--action-disabled-bg)",
          "disabled-fg": "var(--action-disabled-fg)",
        },
        semantic: {
          success: "var(--semantic-success)",
          "success-bg": "var(--semantic-success-bg)",
          "success-border": "var(--semantic-success-border)",
          warning: "var(--semantic-warning)",
          "warning-bg": "var(--semantic-warning-bg)",
          "warning-border": "var(--semantic-warning-border)",
          danger: "var(--semantic-danger)",
          "danger-hover": "var(--semantic-danger-hover)",
          "danger-bg": "var(--semantic-danger-bg)",
          "danger-border": "var(--semantic-danger-border)",
          info: "var(--semantic-info)",
          "info-bg": "var(--semantic-info-bg)",
          "info-border": "var(--semantic-info-border)",
          neutral: "var(--semantic-neutral)",
          "neutral-bg": "var(--semantic-neutral-bg)",
          "neutral-border": "var(--semantic-neutral-border)",
        },
      },
      borderRadius: {
        lg: "0.5rem",
        md: "0.375rem",
        sm: "0.25rem",
      },
      boxShadow: {
        xs: "0 1px 2px 0 rgba(53, 77, 92, 0.06)",
      },
    },
  },
  plugins: [],
};

export default config;
