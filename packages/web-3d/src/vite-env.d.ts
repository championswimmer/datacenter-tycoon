/// <reference types="vite/client" />

// CSS Modules (also used by the shared `@datacenter-tycoon/web` sources this package compiles).
declare module "*.module.css" {
  const classes: Record<string, string>;
  export default classes;
}
