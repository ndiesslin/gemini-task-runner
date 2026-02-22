export interface TaskState {
  taskId: string;
  task: string;
  status: 'in_progress' | 'completed' | 'failed';
  currentPhase: string;
  phases: Record<string, Phase>;
  subtasks: SubTask[];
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
