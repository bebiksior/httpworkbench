import type { KnipConfig } from "knip";

const config: KnipConfig = {
  workspaces: {
    "packages/frontend": {
      project: ["src/**/*.{ts,vue,css}"],
    },
    "packages/backend": {
      project: ["src/**/*.ts"],
    },
    "packages/shared": {
      project: ["src/**/*.ts"],
    },
  },
  vue: {
    enabled: true,
  },
};

export default config;
