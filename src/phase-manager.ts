import * as path from 'path';
import { StateStore } from './state-store';
import { TaskState, AgentOutput, SubTask } from './types';
import { dispatchAgent } from './agent-dispatcher';
import { WorkerPool, WorkerTask } from './worker-pool';
import * as fs from 'fs';

/**
 * Logic for transitions between Design, Plan, Execute, and Validate phases.
 */
export class PhaseManager {
  private stateStore: StateStore;
  private workerPool: WorkerPool;
  private projectRoot: string;

  constructor(stateStore: StateStore, projectRoot: string, maxConcurrent: number = 3) {
    this.stateStore = stateStore;
    this.workerPool = new WorkerPool(maxConcurrent);
    this.projectRoot = projectRoot;
  }

  /**
   * Runs a specific phase of the task.
   * 
   * @param phaseName - The name of the phase to run.
   * @param state - The current task state.
   */
  async runPhase(phaseName: string, state: TaskState): Promise<void> {
    const previousErrors = state.phases[phaseName]?.errors || [];
    await this.stateStore.updatePhase(phaseName, { status: 'in_progress' });
    
    // Save error context for the agent to use in retry
    if (previousErrors.length > 0) {
      const errorContextPath = path.join(this.projectRoot, `.error-${phaseName.toLowerCase()}.md`);
      fs.writeFileSync(errorContextPath, `PREVIOUS ATTEMPT ERRORS:\n\n${previousErrors.join('\n')}\n\nPlease analyze these errors and correct your approach in this attempt.`);
    }

    try {
      let output: AgentOutput;
      switch (phaseName) {
        case 'Design':
          output = await this.runDesign(state);
          break;
        case 'Plan':
          output = await this.runPlan(state);
          break;
        case 'Execute':
          output = await this.runExecute(state);
          break;
        case 'Review':
          output = await this.runReview(state);
          break;
        case 'Validate':
          output = await this.runValidate(state);
          break;
        default:
          throw new Error(`Unknown phase: ${phaseName}`);
      }

      if (output.status === 'failure') {
        throw new Error(`Phase ${phaseName} failed: ${output.taskReport}`);
      }

      await this.stateStore.updatePhase(phaseName, {
        status: 'completed',
        output: output
      });
    } catch (error: any) {
      await this.stateStore.updatePhase(phaseName, {
        status: 'failed',
        errors: [error.message]
      });
      throw error;
    }
  }

  /**
   * Design Phase: Call Architect with user request.
   */
  private async runDesign(state: TaskState): Promise<AgentOutput> {
    const promptFile = path.join(this.projectRoot, 'prompts', 'design.md');
    const taskFilePath = path.join(this.projectRoot, '.user-task.md');
    fs.writeFileSync(taskFilePath, `USER TASK: ${state.task}`);
    
    const contextFiles = [taskFilePath];
    const errorFile = path.join(this.projectRoot, '.error-design.md');
    if (fs.existsSync(errorFile)) contextFiles.push(errorFile);

    return await dispatchAgent('Architect', promptFile, contextFiles);
  }

  /**
   * Plan Phase: Call Planner with architectural design.
   */
  private async runPlan(state: TaskState): Promise<AgentOutput> {
    const designOutput = state.phases['Design']?.output;
    if (!designOutput) {
      throw new Error('Design output not found. Cannot proceed to Plan phase.');
    }

    const designFilePath = path.join(this.projectRoot, '.design-output.md');
    fs.writeFileSync(designFilePath, designOutput.taskReport);

    const promptFile = path.join(this.projectRoot, 'prompts', 'plan.md');
    
    const contextFiles = [designFilePath];
    const errorFile = path.join(this.projectRoot, '.error-plan.md');
    if (fs.existsSync(errorFile)) contextFiles.push(errorFile);

    const output = await dispatchAgent('Planner', promptFile, contextFiles);

    if (output.status === 'success') {
      try {
        const responseText = output.taskReport;
        const jsonMatch = responseText.match(/```json\n?([\s\S]*?)\n?```/) || 
                          responseText.match(/\[\s*{[\s\S]*}\s*\]/) ||
                          responseText.match(/\{\s*[\s\S]*\s*\}/);
        
        let subtasks = null;
        if (jsonMatch) {
          const parsed = JSON.parse(jsonMatch[1] || jsonMatch[0]);
          if (Array.isArray(parsed)) {
            subtasks = parsed;
          } else if (parsed.subTasks || parsed.subtasks) {
            subtasks = parsed.subTasks || parsed.subtasks;
          } else if (parsed.taskReport && typeof parsed.taskReport === 'string') {
             // Second attempt at matching in case it was a double-wrapped string
             const innerMatch = parsed.taskReport.match(/\[\s*{[\s\S]*}\s*\]/);
             if (innerMatch) subtasks = JSON.parse(innerMatch[0]);
          }
        }

        if (!subtasks && output.downstreamContext && (output.downstreamContext as any).subTasks) {
          subtasks = (output.downstreamContext as any).subTasks;
        }

        if (Array.isArray(subtasks)) {
          state.subtasks = subtasks.map((st: any) => ({
            id: st.id ? st.id.toString() : `subtask-${Math.random().toString(36).substr(2, 9)}`,
            role: st.role || 'Coder',
            type: 'original',
            status: 'pending',
            dependsOn: (st.dependencies || st.dependsOn || []).map((d: any) => d.toString()),
            description: st.description || st.name || st.task || ''
          }));
          await this.stateStore.save(state);
        } else {
           throw new Error('Planner output did not contain a valid subtask list.');
        }
      } catch (e: any) {
        fs.writeFileSync(path.join(this.projectRoot, 'plan-parsing-error.log'), `ERROR: ${e.message}\n\nRESPONSE_TEXT:\n${output.taskReport}`);
        console.warn('Failed to parse subtasks from Planner output:', e.message);
        throw e;
      }
    }

    return output;
  }

  /**
   * Execute Phase: Decompose plan and run Coder sub-tasks in topological order.
   */
  private async runExecute(state: TaskState): Promise<AgentOutput> {
    const designOutput = state.phases['Design']?.output;
    const planOutput = state.phases['Plan']?.output;

    if (!designOutput || !planOutput) {
      throw new Error('Design or Plan output not found. Cannot proceed to Execute phase.');
    }

    const designFilePath = path.join(this.projectRoot, '.design-output.md');
    const planFilePath = path.join(this.projectRoot, '.plan-output.md');
    
    fs.writeFileSync(designFilePath, designOutput.taskReport);
    fs.writeFileSync(planFilePath, planOutput.taskReport);

    if (state.subtasks.length === 0) {
      throw new Error('No subtasks found in the plan. Cannot proceed to Execute phase.');
    }

    const completedTaskIds = new Set<string>();
    // Subtasks already completed in a previous resumed session
    state.subtasks.forEach(st => {
      if (st.status === 'completed') {
        completedTaskIds.add(st.id);
      }
    });

    const pendingTasks = state.subtasks.filter(st => st.status !== 'completed');
    let anyFailure = false;

    const errorFile = path.join(this.projectRoot, '.error-execute.md');
    const executeErrorContext = fs.existsSync(errorFile) ? [errorFile] : [];

    while (pendingTasks.length > 0) {
      const readyTasks = pendingTasks.filter(st => 
        st.dependsOn.every(depId => completedTaskIds.has(depId))
      );

      if (readyTasks.length === 0 && pendingTasks.length > 0) {
        throw new Error(`Circular dependency or missing dependency detected: ${pendingTasks.map(t => t.id).join(', ')}`);
      }

      if (readyTasks.length === 0) break;

      const workerTasks: WorkerTask[] = readyTasks.map(subtask => {
        const subtaskFilePath = path.join(this.projectRoot, `.subtask-${subtask.id}.md`);
        fs.writeFileSync(subtaskFilePath, `SUBTASK DETAILS:\n${JSON.stringify(subtask, null, 2)}`);

        // Find context from dependent tasks
        const dependencyContextFiles: string[] = [];
        subtask.dependsOn.forEach(depId => {
          const depTask = state.subtasks.find(t => t.id === depId);
          if (depTask && depTask.output) {
            const depOutputPath = path.join(this.projectRoot, `.output-${depId}.md`);
            fs.writeFileSync(depOutputPath, `OUTPUT FROM DEPENDENCY ${depId}:\n\n${depTask.output.taskReport}`);
            dependencyContextFiles.push(depOutputPath);
          }
        });

        return {
          subtask,
          agentName: subtask.role,
          promptFile: path.join(this.projectRoot, 'prompts', 'execute.md'),
          contextFiles: [designFilePath, planFilePath, subtaskFilePath, ...dependencyContextFiles, ...executeErrorContext]
        };
      });

      const batchResults = await this.workerPool.run(workerTasks);
      
      for (const subtask of readyTasks) {
        const output = batchResults.get(subtask.id);
        if (output) {
          subtask.status = output.status === 'success' ? 'completed' : 'failed';
          subtask.output = output;
          if (subtask.status === 'failed') {
            anyFailure = true;
          } else {
            completedTaskIds.add(subtask.id);
          }
        }
        
        const index = pendingTasks.indexOf(subtask);
        if (index > -1) {
          pendingTasks.splice(index, 1);
        }
      }

      await this.stateStore.save(state);
      if (anyFailure) break;
    }

    if (anyFailure) {
      return {
        status: 'failure',
        taskReport: `Execution failed for some subtasks.`,
        downstreamContext: { interfaces: [], patterns: [], integrationPoints: [], assumptions: [], warnings: [] }
      };
    }

    return {
      status: 'success',
      taskReport: 'All subtasks completed successfully.',
      downstreamContext: { interfaces: [], patterns: [], integrationPoints: [], assumptions: [], warnings: [] }
    };
  }

  /**
   * Review Phase: Call Architect to critique the implementation and provide fixes.
   */
  private async runReview(state: TaskState): Promise<AgentOutput> {
    const designOutput = state.phases['Design']?.output;
    const planOutput = state.phases['Plan']?.output;

    if (!designOutput || !planOutput) {
       throw new Error('Design or Plan output not found. Cannot proceed to Review phase.');
    }

    const designFilePath = path.join(this.projectRoot, '.design-output.md');
    const planFilePath = path.join(this.projectRoot, '.plan-output.md');
    const executeFilePath = path.join(this.projectRoot, '.execute-outputs.md');

    fs.writeFileSync(designFilePath, designOutput.taskReport);
    fs.writeFileSync(planFilePath, planOutput.taskReport);

    const subtaskOutputs = state.subtasks
      .map(st => `### Subtask: ${st.role} (ID: ${st.id})\nStatus: ${st.status}\n\n${st.output?.taskReport || 'No report available.'}`)
      .join('\n\n---\n\n');
    fs.writeFileSync(executeFilePath, subtaskOutputs);

    const promptFile = path.join(this.projectRoot, 'prompts', 'review.md');
    
    const contextFiles = [designFilePath, planFilePath, executeFilePath];
    const errorFile = path.join(this.projectRoot, '.error-review.md');
    if (fs.existsSync(errorFile)) contextFiles.push(errorFile);

    return await dispatchAgent('Architect', promptFile, contextFiles);
  }

  /**
   * Validate Phase: Call Tester with final combined output.
   */
  private async runValidate(state: TaskState): Promise<AgentOutput> {
    const designOutput = state.phases['Design']?.output;
    const planOutput = state.phases['Plan']?.output;

    if (!designOutput || !planOutput) {
       throw new Error('Design or Plan output not found. Cannot proceed to Validate phase.');
    }

    const designFilePath = path.join(this.projectRoot, '.design-output.md');
    const planFilePath = path.join(this.projectRoot, '.plan-output.md');
    const executeFilePath = path.join(this.projectRoot, '.execute-outputs.md');
    const reviewOutput = state.phases['Review']?.output;
    const reviewFilePath = path.join(this.projectRoot, '.review-output.md');

    fs.writeFileSync(designFilePath, designOutput.taskReport);
    fs.writeFileSync(planFilePath, planOutput.taskReport);

    const subtaskOutputs = state.subtasks
      .map(st => `### Subtask: ${st.role} (ID: ${st.id})\nStatus: ${st.status}\n\n${st.output?.taskReport || 'No report available.'}`)
      .join('\n\n---\n\n');
    fs.writeFileSync(executeFilePath, subtaskOutputs);
    
    if (reviewOutput) {
      fs.writeFileSync(reviewFilePath, reviewOutput.taskReport);
    }

    const promptFile = path.join(this.projectRoot, 'prompts', 'validate.md');
    
    const contextFiles = [designFilePath, planFilePath, executeFilePath];
    if (fs.existsSync(reviewFilePath)) contextFiles.push(reviewFilePath);
    
    const errorFile = path.join(this.projectRoot, '.error-validate.md');
    if (fs.existsSync(errorFile)) contextFiles.push(errorFile);

    return await dispatchAgent('Tester', promptFile, contextFiles);
  }
}
