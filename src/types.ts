export type TaskStatus = 'designing' | 'planning' | 'executing' | 'reviewing' | 'recovering' | 'refining' | 'validating' | 'completed' | 'failed';

export interface TaskState {
  taskId: string;
  task: string;
  status: TaskStatus;
  currentPhase: string;
  phases: Record<string, Phase>;
  subtasks: SubTask[];
  history: Array<{ timestamp: number; state: TaskStatus; event: string }>;
  retryCounts: Record<string, number>;
  reviewIterations: number;
}

export interface Phase {
  name: string;
  status: 'pending' | 'in_progress' | 'completed' | 'failed';
  output?: any;
  errors: string[];
}

export interface SubTask {
  id: string;
  role: string;
  description: string;
  type: 'original' | 'recovery' | 'refinement';
  status: 'pending' | 'in_progress' | 'completed' | 'failed';
  dependsOn: string[];
  output?: any;
}

export interface AgentOutput {
  status: 'success' | 'failure' | 'partial';
  taskReport: string;
  downstreamContext: {
    interfaces: string[];
    patterns: string[];
    integrationPoints: string[];
    assumptions: string[];
    warnings: string[];
  };
}
