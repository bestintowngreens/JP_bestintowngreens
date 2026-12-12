// Not wired into package.json yet. To run these tests:
//   npm i -D vitest@1 jsdom @testing-library/react@14 @testing-library/user-event@14
//   npx vitest run
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "jsdom",
    include: ["tests/**/*.test.ts", "tests/**/*.test.tsx"],
    globals: true,
    testTimeout: 8000,
  },
});
