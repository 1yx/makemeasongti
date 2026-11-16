// production-core 入口：从 bridges/ 模块重导出，保持原 import 接口不变。
export {strokeOrderRules,defaultReversed} from './bridges/shared.mjs';
export {skeleton} from './bridges/skeleton.mjs';
export {recoverBridge} from './bridges/recovery.mjs';
export {generate} from './bridges/generate.mjs';
