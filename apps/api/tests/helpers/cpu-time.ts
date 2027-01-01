export function cpuTimeMs(): number {
  const { system, user } = process.cpuUsage();
  return (system + user) / 1_000;
}
