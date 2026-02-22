import { StateStore } from './state-store';
import { PhaseManager } from './phase-manager';
import { TaskState, Phase, TaskStatus } from './types';

/**
 * Main orchestrator class to manage the task lifecycle.
 */
export class Runner {
  private stateStore: StateStore;
  private phaseManager: PhaseManager;
  private state: TaskState | null = null;

  constructor(stateFilePath: string, projectRoot: string, maxConcurrent: number = 3) {
    this.stateStore = new StateStore(stateFilePath);
    this.phaseManager = new PhaseManager(this.stateStore, projectRoot, maxConcurrent);
  }

  /**
   * Starts a new task or resumes an existing one.
   * 
   * @param initialState - Optional initial state to start with.
   */
  async start(initialState?: TaskState): Promise<void> {
    if (initialState) {
      this.state = initialState;
      await this.stateStore.save(this.state);
    } else {
      this.state = await this.stateStore.load();
    }

    if (!this.state) {
      throw new Error('No state provided and no state file found.');
    }

    await this.runLoop();
  }

  /**
   * Resumes a task from the saved state file.
   */
  async resume(): Promise<void> {
    this.state = await this.stateStore.load();
    if (!this.state) {
      throw new Error('No state file found to resume.');
    }
    await this.runLoop();
  }

  /**
   * Main execution loop that coordinates between phases.
   */
  private async runLoop(): Promise<void> {
    if (!this.state) return;

    const phases = ['Design', 'Plan', 'Execute', 'Review', 'Validate'];
    
    // Ensure all phases are initialized in the state
    for (const phaseName of phases) {
      if (!this.state.phases[phaseName]) {
        this.state.phases[phaseName] = this.createInitialPhase(phaseName);
      }
    }

    this.state.status = 'designing';
    this.state.retryCounts = this.state.retryCounts || {};
    this.state.reviewIterations = this.state.reviewIterations || 0;
    this.state.history = this.state.history || [];
    await this.stateStore.save(this.state);

    try {
      for (const phaseName of phases) {
        const phase = this.state.phases[phaseName];
        if (phase && phase.status === 'completed') {
          continue;
        }

        this.state.currentPhase = phaseName;
        // Update status based on phase
        const phaseToStatus: Record<string, TaskStatus> = {
          'Design': 'designing',
          'Plan': 'planning',
          'Execute': 'executing',
          'Review': 'reviewing',
          'Validate': 'validating'
        };
        this.state.status = phaseToStatus[phaseName] || this.state.status;
        this.state.history.push({ timestamp: Date.now(), state: this.state.status, event: `Entering phase ${phaseName}` });
        
        await this.stateStore.save(this.state);

        let retryCount = 0;
        const maxRetries = 2;
        let phaseSuccess = false;

        while (retryCount <= maxRetries && !phaseSuccess) {
          try {
            await this.phaseManager.runPhase(phaseName, this.state);
            phaseSuccess = true;
          } catch (error: any) {
            retryCount++;
            console.warn(`Phase ${phaseName} failed (attempt ${retryCount}/${maxRetries + 1}): ${error.message}`);
            
            if (retryCount > maxRetries) {
              throw error;
            }
            
            // Brief delay before retry
            await new Promise(resolve => setTimeout(resolve, 2000));
            
            // Reload state for retry context
            const retryState = await this.stateStore.load();
            if (retryState) {
              this.state = retryState;
            }
          }
        }
        
        // Reload state after phase completion to get updated output and status
        const updatedState = await this.stateStore.load();
        if (updatedState) {
          this.state = updatedState;
        }
      }

      this.state.status = 'completed';
      await this.stateStore.save(this.state);
    } catch (error: any) {
      // Reload state after error to ensure we have the phase failure status and errors
      const updatedState = await this.stateStore.load();
      if (updatedState) {
        this.state = updatedState;
      }

      if (this.state) {
        this.state.status = 'failed';
        await this.stateStore.save(this.state);
      }
      throw error;
    }
  }

  /**
   * Creates an initial phase object.
   */
  private createInitialPhase(name: string): Phase {
    return {
      name,
      status: 'pending',
      errors: []
    };
  }
}
