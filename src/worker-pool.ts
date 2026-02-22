import { AgentOutput, SubTask } from './types';
import { dispatchAgent } from './agent-dispatcher';

/**
 * Represents a task to be executed by the worker pool.
 */
export interface WorkerTask {
  subtask: SubTask;
  agentName: string;
  promptFile: string;
  contextFiles: string[];
}

/**
 * Utility for concurrent execution of independent sub-tasks using the AgentDispatcher.
 * Note: Since dispatchAgent is currently synchronous, true concurrency is limited
 * by the single-threaded nature of Node.js unless dispatchAgent is made asynchronous
 * or workers are run in separate threads/processes. This implementation provides
 * the structure for parallel execution.
 */
export class WorkerPool {
  private maxConcurrent: number;
  private queue: WorkerTask[] = [];
  private results: Map<string, AgentOutput> = new Map();

  constructor(maxConcurrent: number = 3) {
    this.maxConcurrent = maxConcurrent;
  }

  /**
   * Runs a set of tasks with limited concurrency.
   * 
   * @param tasks - The tasks to execute.
   * @returns A map of subtask IDs to their agent outputs.
   */
  async run(tasks: WorkerTask[]): Promise<Map<string, AgentOutput>> {
    this.queue = [...tasks];
    this.results.clear();

    if (this.queue.length === 0) {
      return this.results;
    }

    const workers: Promise<void>[] = [];
    const workerCount = Math.min(this.maxConcurrent, this.queue.length);

    for (let i = 0; i < workerCount; i++) {
      workers.push(this.worker());
    }

    await Promise.all(workers);
    return this.results;
  }

  /**
   * Worker loop that pulls tasks from the queue and executes them.
   */
  private async worker(): Promise<void> {
    while (this.queue.length > 0) {
      const task = this.queue.shift();
      if (!task) break;

      try {
        const output = await this.executeTask(task);
        this.results.set(task.subtask.id, output);
      } catch (error: any) {
        this.results.set(task.subtask.id, {
          status: 'failure',
          taskReport: error.message || 'Unknown error during subtask execution',
          downstreamContext: {
            interfaces: [],
            patterns: [],
            integrationPoints: [],
            assumptions: [],
            warnings: []
          }
        });
      }
    }
  }

  /**
   * Executes a single task.
   * Wraps the synchronous dispatchAgent in a Promise and uses setImmediate
   * to allow the event loop to process other events between tasks.
   */
  private executeTask(task: WorkerTask): Promise<AgentOutput> {
    return new Promise((resolve) => {
      setImmediate(() => {
        try {
          const output = dispatchAgent(task.agentName, task.promptFile, task.contextFiles);
          resolve(output);
        } catch (error: any) {
          resolve({
            status: 'failure',
            taskReport: error.message || 'Unknown error',
            downstreamContext: {
              interfaces: [],
              patterns: [],
              integrationPoints: [],
              assumptions: [],
              warnings: []
            }
          });
        }
      });
    });
  }
}
