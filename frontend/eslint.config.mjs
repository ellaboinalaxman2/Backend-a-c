import { defineConfig } from "eslint/config";
export default defineConfig([
  { ignores: ["dist/**", "node_modules/**"] },
  { files: ["src/**/*.{js,jsx}"], languageOptions: {
      ecmaVersion: "latest", sourceType: "module", parserOptions: { ecmaFeatures: { jsx: true } }
    }, rules: { "no-unreachable": "error", "no-constant-condition": "warn" } }
]);
