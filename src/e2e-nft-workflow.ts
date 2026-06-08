import * as dotenv from 'dotenv';
import * as readline from 'readline';

import { OumlaClientWrapper } from './OumlaClientWrapper';
import { OumlaSdkApiError } from '@oumla/sdk';

dotenv.config();

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout,
});
const prompt = (query: string) =>
  new Promise<string>((resolve) => rl.question(query, resolve));

async function executeIntegrationHarness() {
  console.log('\n==================================================');
  console.log('OUMLA ENTERPRISE INTEGRATION HARNESS & AUDIT TOOL');
  console.log('==================================================\n');

  const API_KEY = process.env.OUMLA_API_KEY;
  const CLIENT_SHARE = process.env.OUMLA_CLIENT_SHARE;

  // [AUDIT FINDING MITIGATION]: Upstream Infrastructure Degradation
  if (!API_KEY || !CLIENT_SHARE) {
    console.error(
      '[CRITICAL] Missing OUMLA_API_KEY or OUMLA_CLIENT_SHARE in environment configuration.',
    );
    console.error(
      "[NOTE] During this audit, the Oumla Dashboard exhibited a '521 Web Server Is Down' error",
    );
    console.error(
      'on the POST /organizations endpoint, preventing the generation of new API credentials.',
    );
    console.error(
      'Please provision a valid API key in the .env file to proceed with the execution.\n',
    );
    process.exit(1);
  }

  const oumla = new OumlaClientWrapper(API_KEY, CLIENT_SHARE);
  const profileRef = `system-actor-${Date.now()}`;

  try {
    // 1. Network Resolution
    console.log('[INFO] Resolving enabled EVM network configurations...');
    const networksRes = await oumla.api.networks.getNetworks({
      skip: 0,
      take: 10,
      enabled: true,
    });

    const ethNetwork = networksRes.networks.find(
      (n) => n.addressFamily === 'EVM',
    );

    if (!ethNetwork)
      throw new Error('No EVM network found in organization configuration.');
    console.log(
      `[OK] Network Resolved: ${ethNetwork.name} (ID: ${ethNetwork.id})`,
    );

    // 2. Profile Provisioning
    console.log(
      `\n[INFO] Provisioning profile entity for reference: ${profileRef}...`,
    );
    await oumla.api.profiles.createProfile({
      reference: profileRef,
      type: 'User',
    });
    console.log(`[OK] Profile provisioned.`);

    // 3. Infrastructure Generation (Wallet & Address)
    // [AUDIT FINDING MITIGATION]: Cryptographic Boundary Violation
    // Passing clientShare in the plaintext HTTP body defeats MPC security.
    // In a secure architecture, this share must remain in the client enclave to sign payloads locally.
    console.log(`\n[INFO] Generating Wallet & Address infrastructure (V2)...`);
    const addressRes = await oumla.api.addresses.createAddressV2({
      reference: profileRef,
      networkId: ethNetwork.id,
      clientShare: oumla.clientShare,
    });

    const addressId = addressRes.data?.id;
    const addressHash = addressRes.data?.address;

    if (!addressId || !addressHash)
      throw new Error('Failed to extract address data from response.');
    console.log(
      `[OK] Infrastructure generated. Address: ${addressHash} (ID: ${addressId})`,
    );

    await prompt(
      '\n[ACTION REQUIRED] Press Enter to initiate NFT Collection deployment...',
    );

    // 4. Smart Contract Deployment
    console.log(`\n[INFO] Initiating NFT Collection deployment sequence...`);
    const collectionRes = await oumla.api.tokenization.createCollection({
      networkId: ethNetwork.id,
      addressId: addressId,
      clientShare: oumla.clientShare,
      type: 'NON_FUNGIBLE_TOKEN',
      displayName: 'Oumla Audit NFT',
      createParams: {
        // [AUDIT FINDING MITIGATION]: Hidden Validation Rules
        // Documentation mandates exactly 5 parameters, but TypeScript interfaces do not enforce tuple length.
        initializeParams: [
          { name: '_name', type: 'string', value: 'AuditToken' },
          { name: '_symbol', type: 'string', value: 'AUDIT' },
          { name: 'defaultAdmin', type: 'address', value: addressHash },
          { name: 'minter', type: 'address', value: addressHash },
          { name: 'pauser', type: 'address', value: addressHash },
        ],
      },
    });

    const collectionWorkflowId = collectionRes.workflowResult.workflowId;

    // [AUDIT FINDING MITIGATION]: Overloaded Operation IDs
    // operationId is semantically overloaded. Here it represents the persistent collectionId.
    const collectionId = collectionRes.workflowResult.operationId;

    const deployResult = await oumla.waitForWorkflow(
      collectionWorkflowId,
      'Collection Deployment',
    );
    const contractAddress = deployResult?.contractAddress;

    if (!contractAddress)
      throw new Error(
        'Failed to resolve contract address from deployment workflow.',
      );
    console.log(`[OK] Contract Address Resolved: ${contractAddress}`);

    await prompt(
      '\n[ACTION REQUIRED] Press Enter to execute Token Minting sequence...',
    );

    // 5. Token Minting
    console.log(
      `\n[INFO] Executing Token Minting sequence to ${addressHash}...`,
    );
    const mintRes = await oumla.api.tokenization.mintToken(collectionId, {
      addressId: addressId,
      clientShare: oumla.clientShare,
      to: addressHash,
      tokenId: '1',
      metadata: {
        name: 'Audit Reward #1',
        description: 'Minted via Integration Harness',
      },
      // [AUDIT FINDING MITIGATION]: Missing Fields in DTO
      // Documentation states `useGasless` and `feeLevel` can be passed here,
      // but TypeScript will throw a compilation error because they are omitted from MintTokenBodyDto.
    });

    await oumla.waitForWorkflow(
      mintRes.workflowResult.workflowId,
      'Token Minting',
    );

    await prompt(
      '\n[ACTION REQUIRED] Press Enter to execute Smart Contract Read operation...',
    );

    // 6. Smart Contract Read Operation
    console.log(`\n[INFO] Executing Smart Contract Read Operation (name)...`);
    const readRes = await oumla.api.contractInteractions.readCallFunction(
      ethNetwork.id,
      contractAddress,
      {
        abiFunction: {
          name: 'name',
          type: 'function',
          inputs: [],
          outputs: [{ name: '', type: 'string', value: {} }],
        },
      },
    );

    // [AUDIT FINDING MITIGATION]: Undocumented Data Wrappers
    // If inputs were required, the SDK silently fails unless the value is wrapped in an undocumented `{ raw: value }` object.
    console.log(`[OK] Contract Name returned: ${readRes.result?.data?.result}`);

    console.log('\n==================================================');
    console.log('[SYSTEM] EXECUTION COMPLETED SUCCESSFULLY');
    console.log('==================================================\n');
  } catch (error: unknown) {
    console.error('\n[FAULT] EXECUTION FAILED');

    if (error instanceof OumlaSdkApiError) {
      if (error.statusCode === 401) {
        console.error(
          '[AUTH] API Error [401]: Unauthorized. Please verify cryptographic credentials.',
        );
        console.error(
          '[NOTE] If credentials cannot be generated due to the 521 Dashboard Error, this failure is expected.',
        );
      } else {
        console.error(
          `[API] Error [${error.statusCode}]:`,
          JSON.stringify(error.body, null, 2),
        );
      }
    } else if (error instanceof Error) {
      console.error(`[RUNTIME] ${error.message}`);
    } else {
      console.error('[UNKNOWN]', error);
    }
  } finally {
    rl.close();
  }
}

executeIntegrationHarness();
