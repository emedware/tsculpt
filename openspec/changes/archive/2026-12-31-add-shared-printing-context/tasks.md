## 1. Implementation and acceptance

- [x] Expose reachable printing parameters from manufacturing operations and resolve them within each model evaluation.
- [x] Exercise PLA and PETG with distinct fixture calibrations, missing calibration, explicit zero allowance and concurrent evaluations with different selections. Verify legacy parameter files and single application of compensation.
- [x] Verify the affected Press pages in English and zh-Hans, capability mappings and sculpt skill examples against the implemented API. Run `npm --prefix press run check:docs`.
- [x] Run targeted integration tests and `npm run test:smoke` locally during implementation and review fixes.
- [x] Enforce host-managed evaluation ownership: empty selections participate, context releases on success/failure before the next evaluation, fallback roots serialize, nested different-context requests isolate or fail explicitly before changing the active context, and function `calibrationRecords` exports evaluate inside the printing context in CLI and worker paths.
- [x] Separate explicit host root/queue evaluations (`withPrintingEvaluation`) from nested requests (`withPrintingContext`), ensure root evaluations launched while a held turn is active serialize and never inherit outer fields, reject fallback nested different-context requests before invocation, and cover CLI + viewer worker function calibration exports.
- [x] Infer standard manufacturing controls for bare consumer model exports using manufacturing operations without an explicit descriptor, and verify viewer Material exposure plus CLI acceptance of saved PETG settings.
- [x] Suppress shared Fit reachability when a relationship fixes its own fit, while keeping it for relationship calls that leave fit shared; cover both small exports, simple local const bindings, defined-value checks, and conditional availability when fit may be undefined.
- [x] Give shared input allowance distinct automatic and explicit numeric states with legacy zero-means-automatic compatibility, and test explicit saved zero resolution.
