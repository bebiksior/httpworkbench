import js from "@eslint/js";
import tseslint from "@typescript-eslint/eslint-plugin";
import tsparser from "@typescript-eslint/parser";
import pluginVue from "eslint-plugin-vue";
import vueParser from "vue-eslint-parser";
import globals from "globals";
import prettierConfig from "eslint-config-prettier";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

const tsconfigRootDir = dirname(fileURLToPath(import.meta.url));

const plugins = { "@typescript-eslint": tseslint };
const rules = {
  "@typescript-eslint/no-unused-vars": [
    "error",
    {
      argsIgnorePattern: "^_",
      varsIgnorePattern: "^_",
    },
  ],
  "@typescript-eslint/no-explicit-any": "error",
  "@typescript-eslint/prefer-optional-chain": "error",
  "@typescript-eslint/no-non-null-assertion": "error",
  "@typescript-eslint/strict-boolean-expressions": "error",
  "no-empty": "off",
};

const typescript = (files, project, globals) => ({
  files: [files],
  languageOptions: {
    parser: tsparser,
    parserOptions: { tsconfigRootDir, project },
    globals,
  },
  plugins,
  rules: { ...tseslint.configs.recommended.rules, ...rules },
});

const bunGlobals = { ...globals.node, Bun: "readonly" };
const browserGlobals = { ...globals.browser, ...globals.es2021 };
const frontendProject = "./packages/frontend/tsconfig.app.json";

export default [
  {
    ignores: [
      "**/node_modules/**",
      "**/dist/**",
      "**/build/**",
      "**/.cache/**",
      "**/coverage/**",
      "**/*.config.js",
      "**/*.config.ts",
    ],
  },
  js.configs.recommended,
  prettierConfig,
  typescript(
    "packages/backend/**/*.ts",
    "./packages/backend/tsconfig.json",
    bunGlobals,
  ),
  typescript("scripts/**/*.ts", "./scripts/tsconfig.json", bunGlobals),
  typescript(
    "packages/shared/**/*.ts",
    "./packages/shared/tsconfig.json",
    globals.es2021,
  ),
  typescript("packages/frontend/**/*.ts", frontendProject, browserGlobals),
  ...pluginVue.configs["flat/recommended"],
  {
    files: ["**/*.vue"],
    languageOptions: {
      parser: vueParser,
      parserOptions: {
        ecmaVersion: "latest",
        sourceType: "module",
        parser: tsparser,
        extraFileExtensions: [".vue"],
        tsconfigRootDir,
        project: frontendProject,
      },
      globals: browserGlobals,
    },
    plugins,
    rules: {
      "vue/multi-word-component-names": "off",
      "vue/require-default-prop": "off",
      "vue/no-unused-vars": "error",
      "vue/max-attributes-per-line": "off",
      "vue/singleline-html-element-content-newline": "off",
      "vue/html-indent": "off",
      "vue/attributes-order": "off",
      "vue/html-self-closing": "off",
      "vue/v-on-event-hyphenation": "off",
      "vue/html-closing-bracket-newline": "off",
      ...rules,
      "no-unused-vars": "off",
      "no-undef": "off",
    },
  },
];
