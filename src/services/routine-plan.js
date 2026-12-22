import { randomInt } from "node:crypto";

const minute = 60000;
const gap = 60 * minute;

// Inputs carry explicit WIB dates and offsets; interpretation of relative dates
// belongs to the caller, so the approved draft can show exact instants.
export function buildRoutinePlan({ start, end, poetryMax = 0, poetryExact = false }, pick = randomInt) {
  const parse = (value) => {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00\+07:00$/.test(value)) throw new Error("Waktu harus memiliki tanggal dan zona WIB yang jelas.");
    const parsed = new Date(value);
    if (!Number.isFinite(parsed.getTime()) || new Date(parsed.getTime() + 7 * 3600000).toISOString().slice(0, 19) !== value.slice(0, 19)) throw new Error("Tanggal atau waktu tidak valid.");
    return parsed.getTime();
  };
  const begin = parse(start);
  const finish = parse(end);
  if (start.slice(11, 16) === end.slice(11, 16)) throw new Error("Jam mulai dan selesai sama; jelaskan apakah yang dimaksud 24 jam.");
  if (finish <= begin || finish - begin > 48 * 3600000) throw new Error("Waktu selesai harus setelah waktu mulai; pastikan tanggalnya jelas.");
  if (!Number.isInteger(poetryMax) || poetryMax < 0 || poetryMax > 3) throw new Error("Routine mendukung paling banyak 3 pesan puitis.");
  const availableMinutes = Math.floor((finish - begin - 2 * gap) / minute);
  if (poetryMax && availableMinutes < (poetryMax - 1) * 60) throw new Error("Rentang terlalu pendek untuk jumlah pesan dan jarak 60 menit.");
  const count = poetryMax ? (poetryExact ? poetryMax : pick(poetryMax) + 1) : 0;
  const poetryTimes = [];
  let earliest = begin + gap;
  for (let i = 0; i < count; i++) {
    const latest = finish - gap - (count - i - 1) * gap;
    const current = earliest + pick(Math.floor((latest - earliest) / minute) + 1) * minute;
    poetryTimes.push(new Date(current).toISOString());
    earliest = current + gap;
  }
  return { start: new Date(begin).toISOString(), end: new Date(finish).toISOString(), poetryTimes };
}
