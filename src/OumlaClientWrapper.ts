import { OumlaSdkApiClient, OumlaSdkApiEnvironment } from '@oumla/sdk';

export class OumlaClientWrapper {
  public readonly api: OumlaSdkApiClient;
  public readonly clientShare: string;

  constructor(apiKey: string, clientShare: string) {
    this.clientShare = clientShare;

    // [AUDIT FINDING MITIGATION]: Environment Configuration Override
    // The documentation states Mainnet requires activation, but the SDK hardcodes
    // 'Mainnet' to the sandbox URL (https://sandbox.oumla.com). We explicitly
    // pass the Mainnet enum here, noting the underlying routing flaw.
    this.api = new OumlaSdkApiClient({
      apiKey: apiKey,
      environment: OumlaSdkApiEnvironment.Mainnet,
    });
  }

  /**
   * [AUDIT FINDING MITIGATION]: Asynchronous State Resolution
   * Due to the lack of Webhook infrastructure for asynchronous operations,
   * we must implement client-side exponential backoff polling to prevent
   * rate-limiting and ensure deterministic state resolution.
   *
   * @param workflowId The Temporal workflow identifier
   * @param operationName Contextual name for logging purposes
   */
  public async waitForWorkflow(
    workflowId: string,
    operationName: string,
  ): Promise<any> {
    console.log(
      `[SYSTEM] Polling workflow state for ${operationName} (ID: ${workflowId})...`,
    );

    const MAX_ATTEMPTS = 15;
    let delayMs = 2000;

    for (let i = 0; i < MAX_ATTEMPTS; i++) {
      const response = await this.api.workflows.getWorkflowStatus(workflowId);

      // [AUDIT FINDING MITIGATION]: State Machine Casing Normalization
      // The SDK returns lowercase 'started' initially, but uppercase
      // 'COMPLETED'/'RUNNING' during polling. Casing must be normalized.
      const status = response.status?.toUpperCase();

      if (status === 'COMPLETED') {
        console.log(`[SUCCESS] ${operationName} completed successfully.`);
        return response.result;
      }

      if (
        status === 'FAILED' ||
        status === 'TERMINATED' ||
        status === 'TIMED_OUT'
      ) {
        throw new Error(
          `[FAULT] Workflow ${workflowId} failed with status: ${status}. Error: ${response.error}`,
        );
      }

      process.stdout.write('.');
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      delayMs = Math.min(delayMs * 1.5, 10000);
    }

    throw new Error(
      `[TIMEOUT] Workflow polling exhausted for ${operationName}`,
    );
  }
}
