#!/usr/bin/env node
// 兼容入口：真正的统一快照在 module-snapshot.mjs；Web 的 data.home.modules 仍走这里。
import { buildSnapshot } from './module-snapshot.mjs'
process.stdout.write(JSON.stringify(buildSnapshot({ cluster: true })) + '\n')
