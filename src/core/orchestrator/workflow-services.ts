import type { TaskGroupStore } from '../group/task-group.js';
import type { PortableWorkflow } from '../portable/workflow.js';
import type { ProductivityLedger } from '../productivity/ledger.js';
import type { WorkflowOrchestratorDeps } from '../shared/types.js';

export interface WorkflowServices {
	readonly deps: WorkflowOrchestratorDeps;
	readonly portable: PortableWorkflow;
	readonly groups: TaskGroupStore;
	readonly productivity: ProductivityLedger;
}
