import { spawnSync } from 'child_process';
import { AgentOutput } from './types';
import * as fs from 'fs';

/**
 * Function that executes the gemini CLI and returns an AgentOutput object.
 * 
 * @param agentName - The name of the agent to call.
 * @param promptFile - The path to the prompt file.
 * @param contextFiles - An array of paths to context files.
 * @returns An AgentOutput object.
 */
export function dispatchAgent(agentName: string, promptFile: string, contextFiles: string[]): AgentOutput {
  try {
    // Read prompt from file
    const promptContent = fs.readFileSync(promptFile, 'utf-8');
    
    // Read context files and append to prompt
    let fullPrompt = "CONTEXT INFORMATION:\n\n";
    if (contextFiles.length > 0) {
      for (const file of contextFiles) {
        if (fs.existsSync(file)) {
          const content = fs.readFileSync(file, 'utf-8');
          fullPrompt += `--- FILE: ${file} ---\n${content}\n\n`;
        }
      }
    } else {
      fullPrompt += "No additional context provided.\n\n";
    }

    fullPrompt += "--- END CONTEXT ---\n\n";
    fullPrompt += `AGENT ROLE: ${agentName}\n\n`;
    fullPrompt += `INSTRUCTIONS:\n${promptContent}`;
    
    // Construct command arguments for spawnSync
    // Using --approval-mode=yolo for autonomous execution
    // Using --output-format=json for structured output
    const args = [
      '--approval-mode', 'yolo',
      '--output-format', 'json',
      '--extensions', 'none'
    ];

    const result = spawnSync('gemini', args, { 
      input: fullPrompt,
      encoding: 'utf-8', 
      maxBuffer: 100 * 1024 * 1024 // Increase buffer size to 100MB
    });

    if (result.error) {
       throw result.error;
    }

    const stdout = result.stdout;
    const stderr = result.stderr;

    if (result.status !== 0) {
       throw new Error(`CLI returned exit code ${result.status}: ${stderr}`);
    }

    try {
      const cliOutput = JSON.parse(stdout);
      const responseText = cliOutput.response || '';
      
      // Try to find a JSON block in the response text
      const jsonMatch = responseText.match(/```json\n?([\s\S]*?)\n?```/) || 
                        responseText.match(/{[\s\S]*}/);
      
      if (jsonMatch) {
        try {
          const parsed = JSON.parse(jsonMatch[1] || jsonMatch[0]);
          return {
            status: parsed.status || 'success',
            taskReport: parsed.taskReport || responseText,
            downstreamContext: parsed.downstreamContext || { interfaces: [], patterns: [], integrationPoints: [], assumptions: [], warnings: [] }
          };
        } catch (e) {
          // Fallback if nested JSON is invalid
        }
      }
      
      return {
        status: 'success',
        taskReport: responseText,
        downstreamContext: { interfaces: [], patterns: [], integrationPoints: [], assumptions: [], warnings: [] }
      };
    } catch (parseError: any) {
      // Log raw output for debugging
      fs.writeFileSync('cli-error.log', `STDOUT:\n${stdout}\n\nSTDERR:\n${stderr}`);
      // Fallback if CLI output is not valid JSON
      return {
        status: 'success',
        taskReport: stdout,
        downstreamContext: { interfaces: [], patterns: [], integrationPoints: [], assumptions: [], warnings: [] }
      };
    }
  } catch (error: any) {
    return {
      status: 'failure',
      taskReport: error.message,
      downstreamContext: {
        interfaces: [],
        patterns: [],
        integrationPoints: [],
        assumptions: [],
        warnings: [`Execution failed with error: ${error.message}`]
      }
    };
  }
}
