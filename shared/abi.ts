// FirstOut ABIs shared by scripts/, server/ and web/. Public data only: no secrets in this folder.
import { parseAbi, parseAbiItem } from "viem";

export const SYSTEM_CONTRACT = "0x8888888888888888888888888888888888888888" as const;

export const AMOUNT_MODE = { ALL: 0, PERCENT: 1, FIXED: 2 } as const;
export const SKIP_REASONS = ["Disarmed", "Expired", "Cooldown", "BelowThreshold", "BelowMinChunk"] as const;

const RULES = "struct Rules { uint16 utilizationThresholdBps; uint8 amountMode; uint256 amountValue; uint256 minChunk; uint64 expiry; uint32 cooldown; }";

export const abi = {
  payable: parseAbi([
    "function debt(address) view returns (uint256)",
    "function reserves(address) view returns (uint256)",
  ]),
  erc20: parseAbi([
    "function balanceOf(address) view returns (uint256)",
    "function approve(address,uint256) returns (bool)",
    "function transfer(address,uint256) returns (bool)",
    "function allowance(address,address) view returns (uint256)",
    "function totalSupply() view returns (uint256)",
    "function faucet()",
    "function lastFaucet(address) view returns (uint256)",
  ]),
  pool: parseAbi([
    "function supply(address asset,uint256 amount,address onBehalfOf,uint16 referralCode)",
    "function withdraw(address asset,uint256 amount,address to) returns (uint256)",
    "function borrow(address asset,uint256 amount,uint256 interestRateMode,uint16 referralCode,address onBehalfOf)",
    "function repay(address asset,uint256 amount,uint256 interestRateMode,address onBehalfOf) returns (uint256)",
    "function availableLiquidity(address) view returns (uint256)",
    "function totalDebt(address) view returns (uint256)",
    "function utilizationBps(address) view returns (uint256)",
    "function debtOf(address) view returns (uint256)",
    "error InsufficientLiquidity(uint256 requested, uint256 available)",
    "error InvalidAmount()",
    "error NoDebt()",
    "event Repay(address indexed reserve, address indexed user, address indexed repayer, uint256 amount, bool useATokens)",
    "event Supply(address indexed reserve, address user, address indexed onBehalfOf, uint256 amount, uint16 indexed referralCode)",
  ]),
  factory: parseAbi([
    RULES,
    "function createAgent(address pool,address asset,address aToken,Rules rules) returns (address)",
    "function agentOf(address,address,address) view returns (address)",
    "function predictAgent(address,address,address) view returns (address)",
    "error AgentExists(address agent)",
    "error InvalidRules()",
    "event AgentArmed(address indexed agent, address indexed owner, address indexed pool, address asset, uint256 minChunk, uint64 expiry)",
  ]),
  agent: parseAbi([
    RULES,
    "function rules() view returns (Rules)",
    "function setRules(Rules rules)",
    "function disarm()",
    "function rearm()",
    "function armed() view returns (bool)",
    "function owner() view returns (address)",
    "function exitedTotal() view returns (uint128)",
    "function lastExit() view returns (uint64)",
    "function exitableAmount() view returns (uint256)",
    "function utilizationBps() view returns (uint256)",
    "error InvalidRules()",
    "error NotOwner()",
    "event Exited(address indexed owner, uint256 amount, uint256 originBlock, bytes32 indexed originTx, uint256 blockNumber, uint256 timestamp)",
    "event Skipped(uint8 indexed reason, bytes32 indexed originTx)",
  ]),
  router: parseAbi([
    "event Batch(bytes32 indexed originTx, uint256 originBlock, uint256 agents)",
    "event ExitAttempt(address indexed agent, bool success, bytes reason, bytes32 indexed originTx, uint256 exited)",
  ]),
  reactive: parseAbi([
    "function agentCount() view returns (uint256)",
    "function router() view returns (address)",
    "function paused() view returns (bool)",
    "function batchCap() view returns (uint256)",
    "function callbackGasLimit() view returns (uint64)",
    "function cursor() view returns (uint256)",
    "function agents(uint256) view returns (address)",
    "function agentInfo(address) view returns (uint128 minChunk, uint64 expiry, bool active, bool known)",
    "event Dispatched(uint256 indexed originTx, uint256 agentCount, uint256 amount, bool requested)",
    "event NoEligibleAgents(uint256 indexed originTx, uint256 amount)",
  ]),
};

/** Named events (safer than indexing into the ABI arrays above). */
export const events = {
  dispatched: parseAbiItem("event Dispatched(uint256 indexed originTx, uint256 agentCount, uint256 amount, bool requested)"),
  noEligible: parseAbiItem("event NoEligibleAgents(uint256 indexed originTx, uint256 amount)"),
  ignored: parseAbiItem("event Ignored(uint256 indexed topic0, uint256 indexed originTx, uint8 code)"),
  batch: parseAbiItem("event Batch(bytes32 indexed originTx, uint256 originBlock, uint256 agents)"),
  repay: parseAbiItem("event Repay(address indexed reserve, address indexed user, address indexed repayer, uint256 amount, bool useATokens)"),
  withdraw: parseAbiItem("event Withdraw(address indexed reserve, address indexed user, address indexed to, uint256 amount)"),
  borrow: parseAbiItem("event Borrow(address indexed reserve, address user, address indexed onBehalfOf, uint256 amount, uint8 interestRateMode, uint256 borrowRate, uint16 indexed referralCode)"),
  updated: parseAbiItem("event AgentUpdated(address indexed agent, uint256 minChunk, uint64 expiry, bool active)"),
  disarmed: parseAbiItem("event AgentDisarmed(address indexed agent)"),
  exitAttempt: parseAbiItem("event ExitAttempt(address indexed agent, bool success, bytes reason, bytes32 indexed originTx, uint256 exited)"),
  skipped: parseAbiItem("event Skipped(uint8 indexed reason, bytes32 indexed originTx)"),
  armed: parseAbiItem("event AgentArmed(address indexed agent, address indexed owner, address indexed pool, address asset, uint256 minChunk, uint64 expiry)"),
  supply: parseAbiItem("event Supply(address indexed reserve, address user, address indexed onBehalfOf, uint256 amount, uint16 indexed referralCode)"),
};

export const explorer = {
  baseTx: (h: string) => `https://sepolia.basescan.org/tx/${h}`,
  baseAddr: (a: string) => `https://sepolia.basescan.org/address/${a}`,
  lasnaTx: (h: string) => `https://lasna.reactscan.net/tx/${h}`,
  lasnaAddr: (a: string) => `https://lasna.reactscan.net/address/${a}`,
};
