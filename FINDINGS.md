# Oumla API & SDK Architecture Audit

## Executive Summary

This document outlines a comprehensive architectural review of the Oumla API, OpenAPI specification, TypeScript SDK, and the developer onboarding experience. The evaluation was conducted from the perspective of an enterprise systems integrator evaluating the platform for production deployment.

While the platform provides a robust foundation for blockchain integration, this audit identified 26 actionable architectural flaws, infrastructure failures, security vulnerabilities, and developer experience (DX) blockers. 

A comprehensive remediation matrix is provided at the end of this document.

---

## Critical & High-Impact Findings

### 1. Upstream Infrastructure Failure Blocks API Key Generation (Critical)
The documentation states that registering is "straightforward" and directs users to the dashboard to obtain an API key. However, during the onboarding flow, the `POST /api/proxy?path=/organizations` endpoint fails with a `521 Web Server Is Down` (Cloudflare) error.

	 ↳ Because the organization creation fails, developers are completely blocked from generating an API key or `clientShare`. The platform is currently unusable for new integrators, halting the developer journey at step one.

### 2. Cryptographic Key Shares Transmitted over Network Defeats MPC Security (Critical)
The [`clientShare`](https://github.com/Oumla/sdk/blob/master/sdks/typescript/api/types/CreateAddressRequestBodyDto.ts#L9) (distributed via the KeyCard) is a sensitive cryptographic key component. However, the SDK requires developers to pass this share as a plaintext string within the JSON body of standard HTTP `POST` requests (e.g., `mintToken`, `createWithdraw`).

	 ↳ In a secure Multi-Party Computation (MPC) or split-key architecture, the client share should *never* leave the client's environment; it should be used to locally sign payloads. By forcing the client to transmit their share to the Oumla API, Oumla's backend temporarily possesses the threshold of shares required to reconstruct the full private key in memory. Furthermore, if a Web Application Firewall (WAF), API Gateway, or APM tool logs the HTTP request bodies, an attacker could scrape the `clientShares`, combine them with Oumla's server-side shares, and completely compromise user funds.

### 3. Dangerous Automatic Retries on Non-Idempotent Operations (Critical)
The SDK's internal fetcher ([`requestWithRetries.ts`](https://github.com/Oumla/sdk/blob/master/sdks/typescript/core/fetcher/requestWithRetries.ts#L62)) is configured to automatically retry requests if the response status is `>= 500`. This logic is applied globally across all HTTP methods.

	 ↳ While automatic retries are standard for idempotent `GET` requests, applying them to state-mutating `POST` requests (e.g., `createWithdraw` or `mintToken`) introduces severe risks. If a blockchain transaction is successfully broadcast but the Oumla database fails to update (yielding a 500 error), the SDK will automatically retry, potentially resulting in accidental double-spends or duplicate token minting.

### 4. Excessive Onboarding Friction for Developer Sandbox (High)
The [documentation](https://docs.oumla.com/guides/quickstart) implies a quick start, but the actual onboarding flow requires mandatory 2FA setup, detailed company profiling, and PDF keycard generation just to access a sandbox environment.

	 ↳ Developers evaluating APIs expect immediate, low-friction sandbox access (e.g., via GitHub/Google OAuth) to test endpoints. Forcing enterprise-grade security steps for a sandbox environment significantly increases the developer abandonment rate.

### 5. Unscalable Polling Architecture for Asynchronous Workflows (High)
The platform relies on Temporal workflows for asynchronous operations like contract deployment and token minting. Currently, the only documented method to verify transaction success is a synchronous [`while(true)`](https://github.com/Oumla/sdk/blob/master/sdks/typescript/example.ts#L29) polling loop against the workflow status endpoint.

	 ↳ Forcing client applications to long-poll an API for blockchain confirmations is unscalable. In a production environment, this will cause massive, unnecessary server load and trigger rate-limiting. A modern API handling asynchronous blockchain states must provide Webhook infrastructure.

### 6. Undocumented Data Wrappers in Contract Interactions (High)
The API documentation for smart contract interactions states that the `[inputs]()` array takes a standard [`value: {}`](https://github.com/Oumla/sdk/blob/master/sdks/typescript/api/types/InputOutputDto.ts#L10) object, and the TypeScript types define this as [`Record<string, unknown>`](https://github.com/Oumla/sdk/blob/master/sdks/typescript/api/types/InputOutputDto.ts#L10). However, the API silently fails unless the value is wrapped in an undocumented `raw` key (e.g., `value: { raw: '0x...' }`).

	 ↳ This completely breaks the developer contract. The documentation says one thing, the types say another, and the backend expects a third. This guarantees a 100% failure rate for first-time integrators attempting to interact with smart contracts.

### 7. Production Environment Points to Sandbox (High)
The December 2025 [changelog](environment) states the environment name was updated from `Production` to [`Mainnet`](https://github.com/Oumla/sdk/blob/master/sdks/typescript/environments.ts#L4). However, inside the SDK's [`environments.ts`](https://github.com/Oumla/sdk/blob/master/sdks/typescript/environments.ts#L4), [`OumlaSdkApiEnvironment.Mainnet`](https://github.com/Oumla/sdk/blob/master/sdks/typescript/environments.ts#L3) is hardcoded to `"https://sandbox.oumla.com"`.

	 ↳ Applications deploying to production using the `Mainnet` environment variable will unknowingly broadcast real transactions to the testnet/sandbox environment, leading to failed deployments and severe data inconsistency.

### 8. Missing Fields in MintTokenBodyDto Promised by Docs (High)
The documentation for [`mintToken()`](https://docs.oumla.com/sdk-reference/tokenization#minttoken) explicitly states that developers can pass `useGasless`, `fee`, and `feeLevel` in the request body. However, the [`MintTokenBodyDto`](https://github.com/Oumla/sdk/blob/master/sdks/typescript/api/resources/tokenization/client/requests/MintTokenBodyDto.ts#L14) TypeScript interface completely omits these fields.

	 ↳ Developers following the official documentation will receive TypeScript compilation errors when attempting to configure gasless minting or custom fees, blocking advanced use cases.

---

## Medium-Impact Findings (State & Type Inconsistencies)

### 9. Typographical Errors in Core Response Schemas
In the [`GetCollectionTokenDetailsResponseDto`](https://github.com/Oumla/sdk/blob/master/sdks/typescript/api/types/GetCollectionTokenDetailsResponseDto.ts#L7) and the underlying [OpenAPI spec](https://github.com/Oumla/sdk/blob/master/fern/openapi/openapi.json#L12120), the primary response object key is misspelled as `collcetion`.

	 ↳ Because the SDK is auto-generated from the OpenAPI spec, this typo forces developers to write `response.data.collcetion`. This triggers linting errors, looks like a consumer-side bug, and degrades trust in the SDK's quality.

### 10. Overloaded and Misleading Operation IDs
When creating a new NFT collection, the [`operationId`](https://github.com/Oumla/sdk/blob/master/sdks/typescript/api/types/WorkflowStartResultDto.ts#L7) returned in the workflow response acts as the persistent `collectionId`.

	 ↳ Semantically, an `operationId` implies a transient, background task identifier. Forcing developers to map a transient-sounding ID to a persistent domain entity (`collectionId`) is highly unintuitive and requires deep documentation diving to uncover.

### 11. Owner vs RecipientAddress Documentation Mismatch
The documentation for retrieving token details instructs developers to log [`tokenDetails.data.owner`](https://docs.oumla.com/guides/workflows/tokenization#step-7-get-token-details). However, the `CollectionTokenDetailDto` does not contain an `owner` field; it uses [`recipientAddress`.](https://github.com/Oumla/sdk/blob/master/sdks/typescript/api/types/CollectionTokenDetailDto.ts#L14)

	 ↳ Developers copying the official guide will receive `undefined` when trying to verify token ownership, leading to confusion and wasted debugging time.

### 12. Fragmented Pagination Schemas
Pagination metadata structures vary wildly across endpoints. Address lists use a [`pagination`](https://github.com/Oumla/sdk/blob/master/sdks/typescript/api/types/AddressListPaginationDto.ts) object (`totalElements`, `totalPages`, `skip`, `take`), [contract templates](https://github.com/Oumla/sdk/blob/master/sdks/typescript/api/types/GetContractsResultDto.ts#L5) use `next` and `count`, and token lists return a flat `total` integer.

	 ↳ Developers cannot abstract a generic, reusable pagination wrapper or table component. Custom pagination logic must be written for every distinct resource type.

### 13. State Machine Casing Mismatches
The [`WorkflowStartResultDto` ](https://github.com/Oumla/sdk/blob/master/sdks/typescript/api/types/WorkflowStartResultDto.ts#L17)returns initial statuses in lowercase (`started`, `already_running`). Conversely, the polling endpoint ([`GetWorkflowStatusResponseDto`](https://docs.oumla.com/sdk-reference/workflows#workflow-status-values)) returns uppercase statuses (`RUNNING`, `COMPLETED`, `FAILED`).

	 ↳ Developers attempting to implement strict state machines or switch statements will encounter unhandled states and silent failures due to casing mismatches.

### 14. EVM Withdrawals Fail Silently at the Type Level
[The documentation](https://docs.oumla.com/guides/workflows/withdrawal#overview) states Ethereum networks only support single-address withdrawals. However, [`CreateWithdrawRequestBodyDTO`](https://github.com/Oumla/sdk/blob/b1e457f6aecb9c9c93d4759677ef94e1a7cefb25/sdks/typescript/api/resources/withdraw/client/requests/CreateWithdrawRequestBodyDto.ts#L17C9-L17C16) types the `from` parameter as `string[]` globally.

	 ↳ The SDK fails to enforce network-specific limitations at the AST/Type level. A developer can pass an array of addresses for an ETH withdrawal, the compiler will allow it, and the transaction will fail at runtime.

### 15. Hidden Validation Rules for Contract Deployment
The documentation states `initializeParams` must be an array of exactly 5 constructor parameter objects. The SDK types this loosely as [`ConstructorParam`](https://github.com/Oumla/sdk/blob/b1e457f6aecb9c9c93d4759677ef94e1a7cefb25/sdks/typescript/api/types/CreateParams.ts#L6).

	 ↳ Critical validation rules are hidden in documentation prose rather than enforced by TypeScript tuple types (e.g., `[T, T, T, T, T]`), leading to easily avoidable runtime deployment failures.

### 16. Ambiguous Amount Formatting
The [`createWithdraw` ](https://docs.oumla.com/guides/workflows/withdrawal#step-1-create-ethereum-withdrawal)documentation shows `amount: '0.1'` (implying Ether/BTC). However, the [`writeContractFunction`](https://github.com/Oumla/sdk/blob/b1e457f6aecb9c9c93d4759677ef94e1a7cefb25/sdks/typescript/example.ts#L323) example shows `amount: '1000000000000000000'` (implying Wei). 

	 ↳ Blockchain APIs must be explicitly clear about denominations. If a developer assumes Ether but the API expects Wei, the transaction will fail. If they assume Wei but the API expects Ether, they will accidentally drain their wallet.

---

## Low-Impact Findings (DX & Documentation Gaps)

### 17. Dashboard UX/UI Inconsistencies
The developer dashboard exhibits several unpolished UI elements: the 2FA prompt asks for a "One-time code" without specifying it is from an authenticator app, the terms agreement toggle state is visually misleading, and the application uses the default React favicon.

	 ↳ These issues degrade brand trust and create unnecessary cognitive load during the initial user experience.

### 18. Forced Pagination on Scalar Values
The [`getNativeBalance`](https://github.com/Oumla/sdk/blob/b1e457f6aecb9c9c93d4759677ef94e1a7cefb25/sdks/typescript/api/resources/assets/client/requests/GetNativeBalanceRequest.ts#L14) endpoint requires `skip` and `take` parameters to retrieve a wallet's native balance.

	 ↳ A native balance is a single scalar value. Forcing pagination parameters to check a single wallet's balance is an architectural anti-pattern likely leaking from a generic repository implementation.

### 19. Inconsistent REST Path Structures
To get details for a specific token, the path uses standard REST nesting: [`GET /collections/{id}/tokens/{tokenId}`](https://github.com/Oumla/sdk/blob/b1e457f6aecb9c9c93d4759677ef94e1a7cefb25/fern/openapi/openapi.json#L4990). To list all tokens, the path changes to [`GET /collection/tokens?id=...`](https://github.com/Oumla/sdk/blob/b1e457f6aecb9c9c93d4759677ef94e1a7cefb25/fern/openapi/openapi.json#L5426).

	 ↳ Unpredictable API routing makes integration with standard REST clients or automated ORM generators difficult.

### 20. Inconsistent Typing for Identical Concepts
The [`feeLevel` ](https://github.com/Oumla/sdk/blob/b1e457f6aecb9c9c93d4759677ef94e1a7cefb25/sdks/typescript/api/resources/tokenization/client/requests/IssueNewTokenRequestBody.ts#L37)parameter is strictly typed as an enum (`LOW`, `MEDIUM`, `HIGH`) in `IssueNewTokenRequestBody`, but loosely typed as `string` in [`MintTokenBodyDto`](https://docs.oumla.com/sdk-reference/tokenization#minttoken) (where it exists in docs but not types).

	 ↳ This breaks TypeScript autocomplete and forces developers to guess accepted values across different endpoints.

### 21. Inconsistent Required Fields for Tokenization
In [`CreateCollectionBodyDto`](https://github.com/Oumla/sdk/blob/master/sdks/typescript/api/resources/tokenization/client/requests/CreateCollectionBodyDto.ts#L28), `useGasless` and `fee` are optional. In [`IssueNewTokenRequestBody`](https://github.com/Oumla/sdk/blob/master/sdks/typescript/api/resources/tokenization/client/requests/IssueNewTokenRequestBody.ts#L31), they are strictly required.

	 ↳ Inconsistent API contracts for nearly identical tokenization operations force developers to write fragmented validation logic.

### 22. Changelog References Non-Existent Methods
The December 2025 changelog instructs developers to use [`getTemporalWorkflowStatus()`](https://docs.oumla.com/changelog#december-2025-5). This method does not exist; the actual method is [`getWorkflowStatus()`](https://github.com/Oumla/sdk/blob/master/sdks/typescript/api/resources/workflows/client/Client.ts#L59).

	 ↳ Developers reading the changelog will attempt to call a non-existent method and assume their SDK version is out of sync.

### 23. Address Families Expose Unsupported Networks
The documentation states only BTC and ETH are supported. The SDK's [`AddressFamily`](https://github.com/Oumla/sdk/blob/master/sdks/typescript/api/types/AddressFamily.ts#L4) enum exposes `MOVE`, `SOLANA`, `COSMOS`, `TRON`, and `STARKNET`.

	 ↳ Developers relying on IntelliSense will attempt to integrate unsupported networks, encountering backend errors.

### 24. Domain Language Confusion
The SDK exposes a `Wallets` resource returning `WalletDataDto`. Transaction endpoints refer to `/api/v1/transactions/wallet/{miniWalletId}`, and address DTOs return [`miniWalletId`](https://github.com/Oumla/sdk/blob/master/sdks/typescript/api/types/AddressDataDto.ts#L20).

	 ↳ This creates domain language confusion regarding whether a "Wallet" and a "MiniWallet" are identical entities or distinct architectural concepts.

### 25. V1 Address Generation Lacks Deprecation Warnings
The SDK exposes both [`createAddress`](https://github.com/Oumla/sdk/blob/b1e457f6aecb9c9c93d4759677ef94e1a7cefb25/sdks/typescript/api/resources/addresses/client/Client.ts#L63) and [`createAddressV2`](https://github.com/Oumla/sdk/blob/b1e457f6aecb9c9c93d4759677ef94e1a7cefb25/sdks/typescript/api/resources/addresses/client/Client.ts#L165). The documentation highly recommends V2, but V1 is not marked with a `@deprecated` JSDoc tag.

	 ↳ Developers will naturally gravitate toward the V1 method, leading to frustrating "Wallet not found" errors that V2 was specifically designed to solve.

### 26. Missing Path Field Mentioned in Changelog
The April 2026 changelog states the `path` field was removed from [`AddressDataDto`](https://github.com/Oumla/sdk/blob/b1e457f6aecb9c9c93d4759677ef94e1a7cefb25/sdks/typescript/api/types/AddressDataDto.ts), but provides no alternative documentation.

	 ↳ Removing cryptographic derivation paths without providing an alternative endpoint breaks backward compatibility for advanced wallet management and auditing use cases.

### 27. Broken Session Termination (Logout Failure) 
The logout functionality on the developer dashboard fails to terminate the active session or redirect the user to an unauthenticated state. This presents a security and user experience flaw. Developers operating on shared or corporate machines cannot securely terminate their sessions, leaving their organization's dashboard, API keys, and billing configurations exposed to unauthorized access. 

---

## Comprehensive Remediation Matrix

| #                                                                                           | Target Module         | Severity | Technical Root Cause                                                     |
| :------------------------------------------------------------------------------------------ | :-------------------- | :------- | :----------------------------------------------------------------------- |
| **[1](#1-upstream-infrastructure-failure-blocks-api-key-generation-critical)**              | Infrastructure        | Critical | Upstream 521 error on `POST /organizations`.                             |
| **[2](#2-cryptographic-key-shares-transmitted-over-network-defeats-mpc-security-critical)** | Security / SDK        | Critical | `clientShare` passed in JSON body payload.                               |
| **[3](#3-dangerous-automatic-retries-on-non-idempotent-operations-critical)**               | Core Fetcher          | Critical | `requestWithRetries` applies to all HTTP methods on 500 errors.          |
| **[4](#4-excessive-onboarding-friction-for-developer-sandbox-high)**                        | Onboarding            | High     | Mandatory 2FA and PDF generation for sandbox access.                     |
| **[5](#5-unscalable-polling-architecture-for-asynchronous-workflows-high)**                 | Workflows             | High     | Lack of event-driven architecture for async blockchain states.           |
| **[6](#6-undocumented-data-wrappers-in-contract-interactions-high)**                        | Contract Interactions | High     | API expects `{ raw: value }` but types define `Record<string, unknown>`. |
| **[7](#7-production-environment-points-to-sandbox-high)**                                   | Environments          | High     | `Mainnet` enum maps to `sandbox.oumla.com`.                              |
| **[8](#8-missing-fields-in-minttokenbodydto-promised-by-docs-high)**                        | Tokenization          | High     | Missing fields in `MintTokenBodyDto`.                                    |
| **[9](#9-typographical-errors-in-core-response-schemas)**                                   | Tokenization          | Medium   | Typo in OpenAPI spec (`collcetion`).                                     |
| **[10](#10-overloaded-and-misleading-operation-ids)**                                       | Tokenization          | Medium   | `operationId` is reused as a persistent database ID.                     |
| **[11](#11-owner-vs-recipientaddress-documentation-mismatch)**                              | Documentation         | Medium   | Docs reference `owner`, DTO uses `recipientAddress`.                     |
| **[12](#12-fragmented-pagination-schemas)**                                                 | Core API              | Medium   | Inconsistent pagination DTOs across different resources.                 |
| **[13](#13-state-machine-casing-mismatches)**                                               | Workflows             | Medium   | Enum casing mismatch between start and poll endpoints.                   |
| **[14](#14-evm-withdrawals-fail-silently-at-the-type-level)**                               | Withdrawals           | Medium   | `from` typed as `string[]` despite EVM single-address limits.            |
| **[15](#15-hidden-validation-rules-for-contract-deployment)**                               | Tokenization          | Medium   | Array length validation documented but not typed.                        |
| **[16](#16-ambiguous-amount-formatting)**                                                   | Documentation         | Medium   | Ambiguous `amount` formatting in examples.                               |
| **[17](#17-dashboard-uxui-inconsistencies)**                                                | Dashboard UI          | Low      | Unpolished UI elements and misleading toggles.                           |
| **[18](#18-forced-pagination-on-scalar-values)**                                            | Assets                | Low      | `skip`/`take` required for a single native balance.                      |
| **[19](#19-inconsistent-rest-path-structures)**                                             | Tokenization          | Low      | Inconsistent path design for collection tokens.                          |
| **[20](#20-inconsistent-typing-for-identical-concepts)**                                    | Tokenization          | Low      | `feeLevel` typed as `string` instead of enum in some DTOs.               |
| **[21](#21-inconsistent-required-fields-for-tokenization)**                                 | Tokenization          | Low      | `useGasless` and `fee` required in some DTOs, optional in others.        |
| **[22](#22-changelog-references-non-existent-methods)**                                     | Documentation         | Low      | Changelog references deprecated/renamed methods.                         |
| **[23](#23-address-families-expose-unsupported-networks)**                                  | Networks              | Low      | `AddressFamily` enum includes unreleased networks.                       |
| **[24](#24-domain-language-confusion)**                                                     | Transactions          | Low      | Mixed use of "Wallet" and "MiniWallet" in DTOs and paths.                |
| **[25](#25-v1-address-generation-lacks-deprecation-warnings)**                              | Addresses             | Low      | V1 address generation lacks `@deprecated` JSDoc tags.                    |
| **[26](#26-missing-path-field-mentioned-in-changelog)**                                     | Addresses             | Low      | `path` removed without alternative documentation.                        |
| **[27](#27-broken-session-termination-logout-failure)**                                     | Dashboard UI          | Low      | Logout fails to clear session/redirect.                                  |
