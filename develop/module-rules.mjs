/**
 * module-rules.mjs — 模块依赖/共享 Pod/启停保护的单一规则来源。
 *
 * 之前 module-plan、reconcile、module-state audit 各写一份同类判断；
 * 规则一改，另外两处不会响。这里只放纯函数，读取 info 的工作交给调用方。
 */

export function depsOf(info) {
  if (!info) return [];
  return [
    ...(Array.isArray(info.depends) ? info.depends : []).filter(d => d !== 'core'),
    ...(Array.isArray(info.requires) ? info.requires : []),
  ];
}

export function requiresOf(info) {
  return info && Array.isArray(info.requires) ? info.requires : [];
}

/** 模块是否与别的模块共享 Pod 组，或自身 k3s.pod 写成了另一组。 */
export function sharedPodConflict(name, info, names, getInfo) {
  if (!info) return false;
  const pod = name.replaceAll('_', '-');
  if (info.k3s?.pod && info.k3s.pod !== pod) return true;
  for (const other of names) {
    if (other === name) continue;
    if (other.replaceAll('_', '-') === pod) return true;
    if (getInfo(other)?.k3s?.pod === pod) return true;
  }
  return false;
}

/** 返回阻止单独启停该模块的全部原因；空数组表示可单个启停。 */
export function toggleProblems(name, info, names, getInfo) {
  if (!info) return ['声明不可解析'];
  const problems = [];
  if (!info.kind || info.kind === 'inject') problems.push('不可单独启停 core 或注入模块');
  if (sharedPodConflict(name, info, names, getInfo)) problems.push('共享 Pod 或对象重名，拒绝单独操作');
  return problems;
}
