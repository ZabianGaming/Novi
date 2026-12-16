import { AsyncLocalStorage } from "node:async_hooks";
import type { ImportWorkflowEnv } from "./import-workflow.ts";

type ImportWorkflowBinding = ImportWorkflowEnv["MY_CONTENT_IMPORTS"];
const binding = new AsyncLocalStorage<ImportWorkflowBinding>();

export function withImportWorkflow<T>(workflow: ImportWorkflowBinding, operation: () => T): T {
  return binding.run(workflow, operation);
}

export function currentImportWorkflow(): ImportWorkflowBinding {
  return binding.getStore();
}
