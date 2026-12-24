// ==================== 10.5 FUELING CALCULATOR ENGINE (v18.2 PURE-LOCAL DETERMINISTIC) ====================
function calcFuelingPlan(rawCfg, weightKg = 68, ftp = 180) {
  const cfg = mergeFuelingConfig(rawCfg);
  const wKg = Math.max(35, Math.min(150, +weightKg || 68));
  const fW = Math.max(80, Math.min(500, +ftp || 180));
  const mode = ['indoor', 'outdoor', 'race'].includes(cfg.mode) ? cfg.mode : 'outdoor';
  const isIndoor = mode === 'indoor';
  const isOutdoor = mode === 'outdoor';
  const isRace = mode === 'race';
  const clampN = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  // 1. Duration & Distance & Zone
  const rawDist = (cfg.distanceKm === '' || cfg.distanceKm == null) ? 90 : +cfg.distanceKm;
  const distKm = isIndoor ? 0 : (rawDist <= 0 ? 0 : clampN(rawDist, 5, 500));
  const elevM = isIndoor ? 0 : clampN(+cfg.elevationM || 0, 0, 10000);
  const avgSpeed = isIndoor ? 0 : clampN(+cfg.avgSpeedKmh || 28, 10, 55);
  const autoDurMin = isIndoor
    ? clampN(Math.round(+cfg.indoorDurMin || 75), 20, 360)
    : (distKm > 0 ? clampN(Math.round(((distKm / avgSpeed) + (elevM / 1000) * 0.28) * 60), 30, 720) : 120);
  const durationMin = (!isIndoor && +cfg.durationOverrideMin >= 20)
    ? clampN(Math.round(+cfg.durationOverrideMin), 20, 720)
    : autoDurMin;
  const hours = durationMin / 60;
  const zone = ['Z2', 'Z3', 'Z4', 'Z5+'].includes(isIndoor ? cfg.indoorZone : cfg.zone)
    ? (isIndoor ? cfg.indoorZone : cfg.zone) : 'Z3';

  // Estimated mechanical energy (kJ)
  const zoneIfMap = { Z2: 0.68, Z3: 0.83, Z4: 0.94, 'Z5+': 1.02 };
  const estKj = Math.round(fW * (zoneIfMap[zone] || 0.78) * durationMin * 60 / 1000);

  // 2. 2D Carb Matrix (Jeukendrup 2014: duration x intensity, shared with fuelNote/getCoachNotes)
  let carbPerHr = getCarbMatrixPerHr(durationMin, zone);

  // Indoor meal-gap adjustments
  let preRideCarbG = 0;
  let firstIntakeMin = 25;
  if (isIndoor) {
    if (cfg.mealGap === '>3h_fasted') {
      preRideCarbG = 25;
      firstIntakeMin = 15;
      if (durationMin < 45 && zone !== 'Z2') carbPerHr = 20;
      else if (durationMin <= 75 && zone === 'Z2') carbPerHr = 20;
    } else if (cfg.mealGap === '<1.5h' && durationMin <= 60 && zone === 'Z2') {
      carbPerHr = 0;
    }
  }

  // 3. Hydration & Sodium (capped at 1000 ml/h EAH guardrail)
  let rawFluidPerHr = 650;
  let sodiumMgPerL = 750;
  let isHotEnv = false;
  if (isIndoor) {
    rawFluidPerHr = { cool_fan: 650, normal: 800, hot_humid: 950 }[cfg.indoorHeat] || 800;
    sodiumMgPerL = { cool_fan: 550, normal: 750, hot_humid: 950 }[cfg.indoorHeat] || 750;
    isHotEnv = cfg.indoorHeat === 'hot_humid';
  } else {
    const tempBase = { cool: 500, moderate: 650, hot: 850 }[cfg.temp] || 650;
    const sweatDelta = { low: -100, med: 0, high: 150 }[cfg.sweatRate] || 0;
    rawFluidPerHr = tempBase + sweatDelta;
    sodiumMgPerL = { cool: 550, moderate: 750, hot: 950 }[cfg.temp] || 750;
    isHotEnv = cfg.temp === 'hot';
  }
  if (cfg.saltySweat) sodiumMgPerL += 300;
  const eahCapTriggered = rawFluidPerHr > 1000;
  const fluidPerHr = clampN(rawFluidPerHr, 400, 1000);
  const sodiumPerHr = Math.round((fluidPerHr / 1000) * sodiumMgPerL);

  const bottleMl = clampN(+cfg.bottleMl || 600, 350, 1000);
  const carryLimitPerLeg = clampN(Math.round(+cfg.carryLimitPerLeg || 2), 1, 3);
  const refillStops = isIndoor ? 0 : clampN(Math.round(+cfg.refillStops || 0), 0, 8);
  const totalFluidMl = Math.round(fluidPerHr * hours);

  // 4. Outdoor Mid-Ride Breakfast Stop Deduction
  const midBfActive = isOutdoor && !!cfg.midBreakfast && durationMin > 60;
  const midBfMin = midBfActive ? clampN(Math.round(+cfg.midBreakfastMin || 90), 30, durationMin - 25) : 0;
  const midBfPauseMin = midBfActive ? (cfg.midBreakfastType === 'heavy_protein_fat' ? 45 : 25) : 0;
  const midBfCarbG = midBfActive ? clampN(Math.round(+cfg.midBreakfastCarb || 70), 20, 140) : 0;
  const midBfSodiumMg = midBfActive ? (cfg.midBreakfastType === 'heavy_protein_fat' ? 500 : 300) : 0;
  const midBfFluidDeduct = (midBfActive && totalFluidMl > 600) ? 300 : 0;

  const carriedFluidMl = Math.max(bottleMl, totalFluidMl - midBfFluidDeduct);
  const bottlesTotal = Math.max(1, Math.ceil(carriedFluidMl / bottleMl));
  const bottlesPerLeg = isIndoor ? bottlesTotal : Math.max(1, Math.ceil(bottlesTotal / (refillStops + 1)));
  const carryExceeded = !isIndoor && bottlesPerLeg > carryLimitPerLeg;
  const minRefillStops = carryExceeded ? Math.max(0, Math.ceil(bottlesTotal / carryLimitPerLeg) - 1) : 0;
  const totalSodiumTarget = Math.round(sodiumPerHr * hours);

  // 5. Bottle Carb Cap, Water-Bottle Split & Concentration (% Osmolality)
  const drinkCarb = Math.max(0, +cfg.drink.carb || 0);
  const drinkNa = Math.max(0, +cfg.drink.sodium || 0);
  const concLimit = isHotEnv ? 0.06 : 0.08;
  const maxCarbPerBottle = Math.floor(bottleMl * concLimit);

  const totalCarbTarget = Math.round(carbPerHr * hours);
  const rideCarbNeeded = Math.max(0, totalCarbTarget - midBfCarbG);

  let carbBottles = 0;
  let mixedBottles = 0;
  let waterBottles = bottlesTotal;
  let effectiveDrinkCarb = 0;
  let effectiveDrinkNa = drinkNa;
  let drinkNaScaled = false;
  let drinkCarbCapped = false;
  let drinkConcClamped = false;
  let highOsmUnresolved = false;
  if (drinkCarb > 0) {
    // NU-01 + NU-R1: Hard-cap single bottle carb to osmolality ceiling (<= 8% normal, <= 6% hot) and scale sodium proportionally
    const safePerBottleCarb = Math.min(drinkCarb, maxCarbPerBottle);
    if (safePerBottleCarb < drinkCarb) {
      drinkConcClamped = true;
      effectiveDrinkNa = Math.round(drinkNa * (safePerBottleCarb / drinkCarb));
      drinkNaScaled = true;
    }

    if (rideCarbNeeded < 15 || safePerBottleCarb <= 0) {
      carbBottles = 0;
      effectiveDrinkCarb = 0;
    } else {
      const maxDrinkCarbBudget = Math.round(rideCarbNeeded * 1.05);
      if (drinkConcClamped) {
        carbBottles = Math.min(bottlesTotal, Math.ceil(rideCarbNeeded / safePerBottleCarb));
        if (carbBottles > 1 && carbBottles * safePerBottleCarb > maxDrinkCarbBudget) {
          carbBottles = Math.min(bottlesTotal, Math.max(1, Math.floor(maxDrinkCarbBudget / safePerBottleCarb)));
        }
        effectiveDrinkCarb = Math.max(0, Math.min(safePerBottleCarb, Math.floor(maxDrinkCarbBudget / carbBottles)));
        if (carbBottles === bottlesTotal && carbBottles * safePerBottleCarb < rideCarbNeeded * 0.90) {
          highOsmUnresolved = true;
        }
      } else {
        carbBottles = Math.min(bottlesTotal, Math.floor(maxDrinkCarbBudget / safePerBottleCarb));
        if (carbBottles === 0) {
          carbBottles = 1;
          effectiveDrinkCarb = Math.min(safePerBottleCarb, rideCarbNeeded);
        } else {
          effectiveDrinkCarb = safePerBottleCarb;
        }
      }
    }
    mixedBottles = carbBottles;
    waterBottles = Math.max(0, bottlesTotal - mixedBottles);
    if (carbBottles < bottlesTotal || effectiveDrinkCarb < drinkCarb) {
      drinkCarbCapped = true;
    }
    // NU-R1: Always re-scale sodium once using final effectiveDrinkCarb after both osmolality and budget capping
    effectiveDrinkNa = Math.round(drinkNa * (effectiveDrinkCarb / drinkCarb));
    drinkNaScaled = effectiveDrinkCarb < drinkCarb;
  } else if (drinkNa > 0) {
    // Pure electrolyte powder (0g carb, >0mg sodium)
    mixedBottles = bottlesTotal;
    waterBottles = 0;
  } else {
    mixedBottles = 0;
    waterBottles = bottlesTotal;
  }
  const drinkCarbTotal = Math.round(effectiveDrinkCarb * carbBottles);
  const bottleConcPct = carbBottles > 0
    ? +((effectiveDrinkCarb / bottleMl) * 100).toFixed(1)
    : 0;
  const remCarbAfterDrink = Math.max(0, rideCarbNeeded - drinkCarbTotal);

  // 6. Carb Allocation across Caffeine Gel / Solid / Main Gel
  const gelMainCarb = Math.max(5, +cfg.gelMain.carb || 22);
  const gelMainNa = Math.max(0, +cfg.gelMain.sodium || 0);
  const gelCaffActive = (isIndoor ? !!cfg.indoorCaffEnabled : !!cfg.gelCaff.enabled) && durationMin >= 60 && remCarbAfterDrink >= 15;
  const gelCaffCarb = Math.max(5, +cfg.gelCaff.carb || 25);
  const gelCaffNa = Math.max(0, +cfg.gelCaff.sodium || 0);
  const gelCaffMg = Math.max(0, +cfg.gelCaff.caff || 75);
  const maxSafeCaffMg = Math.round(wKg * 5);

  let caffGelCount = 0;
  if (gelCaffActive) {
    caffGelCount = (durationMin >= 210 && gelCaffMg * 2 <= maxSafeCaffMg && remCarbAfterDrink >= gelCaffCarb * 2.5) ? 2 : 1;
  }
  let caffTotalMg = caffGelCount * gelCaffMg;

  // Solid share cap by intensity (Z5+: 0%, Z4: <=20%, Z3: <=35%, Z2: <=45%)
  const solidCarb = Math.max(5, +cfg.solid.carb || 30);
  const solidNa = Math.max(0, +cfg.solid.sodium || 0);
  let solidShareCap = 0;
  if (zone === 'Z5+') solidShareCap = 0;
  else if (zone === 'Z4') solidShareCap = durationMin >= 120 ? 0.20 : 0;
  else if (zone === 'Z3') solidShareCap = (!isIndoor && durationMin >= 90) ? 0.35 : 0;
  else solidShareCap = durationMin >= 75 ? 0.45 : 0;

  let solidCount = 0;
  const remForSolidGel = Math.max(0, remCarbAfterDrink - caffGelCount * gelCaffCarb);
  if (cfg.solid.enabled && solidShareCap > 0 && remForSolidGel >= solidCarb * 0.7) {
    const maxSolidCarb = remCarbAfterDrink * solidShareCap;
    solidCount = Math.floor(maxSolidCarb / solidCarb);
    if (solidCount === 0 && maxSolidCarb >= solidCarb * 0.72) solidCount = 1;
    while (solidCount > 0 && solidCount * solidCarb > remForSolidGel + 10) solidCount--;
  }

  const gelCarbRem = Math.max(0, remForSolidGel - solidCount * solidCarb);
  let mainGelCount = 0;
  if (gelCarbRem >= 10) {
    if (gelCarbRem < gelMainCarb * 0.72) {
      mainGelCount = 0.5;
    } else {
      const fl = Math.max(1, Math.floor(gelCarbRem / gelMainCarb));
      const ce = Math.ceil(gelCarbRem / gelMainCarb);
      const baseOther = drinkCarbTotal + caffGelCount * gelCaffCarb + solidCount * solidCarb + midBfCarbG;
      const ceTotal = baseOther + ce * gelMainCarb;
      if (totalCarbTarget > 0 && ceTotal > totalCarbTarget * 1.15 && (ceTotal - totalCarbTarget) >= 12) {
        mainGelCount = fl;
      } else {
        mainGelCount = Math.abs(ce * gelMainCarb - gelCarbRem) < Math.abs(fl * gelMainCarb - gelCarbRem) ? ce : fl;
      }
    }
  }
  const spareGelCount = (!isIndoor && cfg.carrySpareGel && durationMin >= 75) ? 1 : 0;

  // 6b. NU-R2 + NU-R3: Pre-schedule solid / main gel / caffeine gel with mid-breakfast pause + 15-min stagger,
  // and reconcile dropped events BEFORE computing final ledger totals, salt caps, warnings, and packing.
  const gelLabel = (FUEL_PRESETS.gelMain[cfg.gelMain.preset] || { label: '主力能量胶' }).label;
  const caffLabel = (FUEL_PRESETS.gelCaff[cfg.gelCaff.preset] || { label: '咖啡因胶' }).label;
  const solidLabel = (FUEL_PRESETS.solid[cfg.solid.preset] || { label: '固态补给' }).label;
  const drinkLabel = (FUEL_PRESETS.drink[cfg.drink.preset] || { label: '水壶电解质' }).label;

  const fmtT = m => {
    if (m < 0) return `T${m}m`;
    const hh = Math.floor(m / 60), mm = m % 60;
    return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
  };

  let lastPostBfMin = -9999;
  const adjustForBf = (m, maxAllowedMin = durationMin - 15) => {
    if (!midBfActive) return m;
    const afterPause = midBfMin + midBfPauseMin;
    if (m >= midBfMin - 10 && m < afterPause) {
      const nextSlot = Math.max(afterPause, lastPostBfMin + 15);
      if (nextSlot <= maxAllowedMin) {
        lastPostBfMin = nextSlot;
        return nextSlot;
      }
      return null;
    }
    if (m >= afterPause && m < lastPostBfMin + 15) {
      const nextSlot = lastPostBfMin + 15;
      if (nextSlot <= maxAllowedMin) {
        lastPostBfMin = nextSlot;
        return nextSlot;
      }
      return null;
    }
    return m;
  };

  const candEvents = [];
  const mainGelEvents = mainGelCount > 0 ? Math.ceil(mainGelCount) : 0;
  const totalSolidAndMain = solidCount + mainGelEvents;
  if (totalSolidAndMain > 0) {
    const startT = firstIntakeMin;
    const endT = Math.max(startT + 15, durationMin - 20);
    const step = totalSolidAndMain > 1 ? (endT - startT) / (totalSolidAndMain - 1) : 0;
    for (let i = 0; i < totalSolidAndMain; i++) {
      const rawT = clampN(Math.round(startT + i * step), 15, durationMin - 15);
      if (i < solidCount) {
        candEvents.push({
          kind: 'solid', order: 0, countDelta: 1, min: rawT, maxAllowedMin: durationMin - 15,
          tag: '固态', title: `${solidLabel} ×1`, detail: `含 ${solidCarb}g 碳水 · ${solidNa}mg 钠（低强度段分小口咀嚼并配水）`,
          carb: solidCarb, sodium: solidNa
        });
      } else if (mainGelCount === 0.5) {
        const halfC = Math.round(gelMainCarb * 0.5), halfNa = Math.round(gelMainNa * 0.5);
        candEvents.push({
          kind: 'mainGel', order: 1, countDelta: 0.5, min: rawT, maxAllowedMin: durationMin - 15,
          tag: '能量胶', title: `${gelLabel} ×0.5（半支或改用普通 22g 胶）`, detail: `约 ${halfC}g 碳水 · ${halfNa}mg 钠（配 100ml 清水/淡电解质水）`,
          carb: halfC, sodium: halfNa
        });
      } else {
        candEvents.push({
          kind: 'mainGel', order: 1, countDelta: 1, min: rawT, maxAllowedMin: durationMin - 15,
          tag: '能量胶', title: `${gelLabel} ×1`, detail: `含 ${gelMainCarb}g 碳水 · ${gelMainNa}mg 钠${cfg.gelMain.dual ? ' · 1:0.8双源' : ''}（配 100–150ml 清水/淡电解质水）`,
          carb: gelMainCarb, sodium: gelMainNa
        });
      }
    }
  }
  if (caffGelCount > 0) {
    const maxCaffMin = Math.max(20, durationMin - 25);
    const tLast = clampN(durationMin - 50, Math.round(durationMin * 0.45), maxCaffMin);
    const caffTimes = caffGelCount === 2
      ? [clampN(Math.round(durationMin * 0.45), 30, Math.max(30, tLast - 45)), tLast]
      : [tLast];
    caffTimes.forEach(ct => {
      candEvents.push({
        kind: 'caffGel', order: 2, countDelta: 1, min: ct, maxAllowedMin: maxCaffMin,
        tag: '咖啡因', title: `${caffLabel} ×1（${gelCaffMg}mg 咖啡因）`, detail: '',
        carb: gelCaffCarb, sodium: gelCaffNa, isCaff: true
      });
    });
  }

  candEvents.sort((a, b) => (a.min - b.min) || (a.order - b.order));
  const fuelEvents = [];
  const scheduledSolidGelMins = [];
  let droppedForMidBfCount = 0;
  let droppedForGelGapCount = 0;
  let droppedSolidCount = 0;
  let droppedMainGelUnits = 0;
  let droppedCaffCount = 0;

  for (const ev of candEvents) {
    let safeT = adjustForBf(ev.min, ev.maxAllowedMin);
    if (safeT === null) {
      if (midBfActive) droppedForMidBfCount++;
      else droppedForGelGapCount++;
      if (ev.kind === 'solid') droppedSolidCount += ev.countDelta;
      else if (ev.kind === 'mainGel') droppedMainGelUnits += ev.countDelta;
      else if (ev.kind === 'caffGel') droppedCaffCount += ev.countDelta;
      continue;
    }
    // Global 15-min stagger between ANY two solid / gel / caff-gel events (even without breakfast)
    if (ev.kind === 'solid' || ev.kind === 'mainGel' || ev.kind === 'caffGel') {
      const hasConflict = t => scheduledSolidGelMins.some(gm => Math.abs(gm - t) < 15);
      const isInBfPause = t => midBfActive && (t >= midBfMin - 10 && t < midBfMin + midBfPauseMin);
      if (hasConflict(safeT)) {
        const minAllowed = ev.kind === 'caffGel' ? 15 : 10;
        const maxPrimary = ev.kind === 'caffGel'
          ? Math.max(minAllowed, Math.min(ev.maxAllowedMin, durationMin - 45))
          : Math.max(minAllowed, ev.maxAllowedMin);
        const searchBounds = (lo, hi) => {
          const span = Math.max(hi - safeT, safeT - lo, 0);
          for (let step = 5; step <= span; step += 5) {
            const bwd = safeT - step;
            if (bwd >= lo && !isInBfPause(bwd) && !hasConflict(bwd)) return bwd;
            const fwd = safeT + step;
            if (fwd <= hi && !isInBfPause(fwd) && !hasConflict(fwd)) return fwd;
          }
          return null;
        };
        let found = searchBounds(minAllowed, maxPrimary);
        if (found === null && ev.kind === 'caffGel' && ev.maxAllowedMin > maxPrimary) {
          found = searchBounds(minAllowed, Math.max(minAllowed, ev.maxAllowedMin));
        }
        if (found === null) {
          droppedForGelGapCount++;
          if (ev.kind === 'solid') droppedSolidCount += ev.countDelta;
          else if (ev.kind === 'mainGel') droppedMainGelUnits += ev.countDelta;
          else if (ev.kind === 'caffGel') droppedCaffCount += ev.countDelta;
          continue;
        }
        safeT = found;
      }
      scheduledSolidGelMins.push(safeT);
    }
    if (midBfActive && safeT >= midBfMin + midBfPauseMin) {
      lastPostBfMin = Math.max(lastPostBfMin, safeT);
    }
    const scheduled = { min: safeT, tag: ev.tag, title: ev.title, detail: ev.detail, carb: ev.carb, sodium: ev.sodium };
    if (ev.isCaff) {
      const minsToEnd = Math.max(0, durationMin - safeT);
      const caffTimingNote = minsToEnd >= 45
        ? `距结束约 ${minsToEnd} 分钟（提前 45–60 分钟生效，避开最后 25 分钟）`
        : `距结束约 ${minsToEnd} 分钟（本场偏短，咖啡因可能仅在尾段/骑后达峰）`;
      scheduled.detail = `含 ${gelCaffCarb}g 碳水 · ${gelCaffNa}mg 钠（${caffTimingNote}）`;
      scheduled.isCaff = true;
    }
    fuelEvents.push(scheduled);
  }

  // Reconcile final counts after mid-breakfast cancellations (NU-R2)
  solidCount = Math.max(0, solidCount - droppedSolidCount);
  mainGelCount = Math.max(0, +(mainGelCount - droppedMainGelUnits).toFixed(1));
  caffGelCount = Math.max(0, caffGelCount - droppedCaffCount);
  caffTotalMg = caffGelCount * gelCaffMg;

  const mainGelCarbTotal = mainGelCount === 0.5 ? Math.round(gelMainCarb * 0.5) : Math.round(mainGelCount) * gelMainCarb;
  const mainGelNaTotal = mainGelCount === 0.5 ? Math.round(gelMainNa * 0.5) : Math.round(mainGelCount) * gelMainNa;

  // 7. Sodium & Salt Capsule Auto-Calculation (NU-02 + NU-R1 + NU-R2: only mixed bottles contribute scaled sodium)
  const drinkSodiumTotal = Math.round(mixedBottles * effectiveDrinkNa);
  const sodiumFromFuel = Math.round(drinkSodiumTotal + mainGelNaTotal + caffGelCount * gelCaffNa + solidCount * solidNa + midBfSodiumMg);
  const sodiumGap = Math.max(0, totalSodiumTarget - sodiumFromFuel);
  const saltNa = Math.max(50, +cfg.saltCap.sodium || 250);
  const rawSaltCaps = (cfg.saltCap.enabled && sodiumGap >= saltNa * 0.65)
    ? Math.floor((sodiumGap + saltNa * 0.35) / saltNa)
    : 0;
  const maxSaltCaps = Math.min(8, Math.max(2, Math.ceil(hours * 1.5)));
  const saltCapCount = Math.min(rawSaltCaps, maxSaltCaps);
  const totalSodiumPlanned = sodiumFromFuel + saltCapCount * saltNa;
  const totalCarbPlanned = Math.round(drinkCarbTotal + mainGelCarbTotal + caffGelCount * gelCaffCarb + solidCount * solidCarb + midBfCarbG);

  const sglt1PerHr = Math.round((
    mainGelCarbTotal * (cfg.gelMain.dual ? 0.56 : 1) +
    caffGelCount * gelCaffCarb * (cfg.gelCaff.dual ? 0.56 : 1) +
    drinkCarbTotal * (cfg.drink.dual ? 0.56 : 1) +
    solidCount * solidCarb * (['banana', 'chews'].includes(cfg.solid.preset) ? 0.60 : 0.80)
  ) / Math.max(0.5, hours));
  const plannedRideCarbPerHr = Math.round((drinkCarbTotal + mainGelCarbTotal + caffGelCount * gelCaffCarb + solidCount * solidCarb) / Math.max(0.5, hours));

  // 8. Race Pre-Race Breakfast Evaluation
  const preHours = [1, 2, 3].includes(+cfg.racePreHours) ? +cfg.racePreHours : 2;
  const preFactor = { 1: 1.0, 2: 1.75, 3: 2.5 }[preHours];
  const raceBfTargetG = Math.round(wKg * preFactor);
  let raceBfCarbG = 0, raceBfProtG = 0, raceBfFatG = 0;
  const raceBfPicked = [];
  for (const item of RACE_BREAKFAST_ITEMS) {
    const qty = Math.max(0, Math.round(+(cfg.raceBreakfast[item.id] || 0)));
    if (qty > 0) {
      raceBfCarbG += item.carb * qty;
      raceBfProtG += item.protein * qty;
      raceBfFatG += item.fat * qty;
      raceBfPicked.push(`${item.name.split(' ')[0]}×${qty}`);
    }
  }
  const raceBfPct = raceBfTargetG > 0 ? Math.round((raceBfCarbG / raceBfTargetG) * 100) : 0;

  // 9. Nutritionist Guardrails & Warnings
  const warnings = [];
  if (carryExceeded) {
    warnings.push({
      level: 'err',
      code: 'CARRY_LIMIT_EXCEEDED',
      minRefillStops,
      text: `当前补水次数下每段需随车 ${bottlesPerLeg} 壶，超出单车上限 ${carryLimitPerLeg} 壶（全程共 ${bottlesTotal} 份）。建议途中至少安排 ${minRefillStops} 次补水点。`
    });
  }
  if (sglt1PerHr > 60) {
    warnings.push({
      level: 'err',
      code: 'SGLT1_LIMIT',
      text: `已配方案每小时单糖当量约 ${sglt1PerHr} g/h，超过单糖 SGLT1 肠道吸收上限 (60 g/h)，极易引起肠胃胀气或渗透性腹泻。建议更换为 1:0.8 双源能量胶或 1:0.8 双源碳水冲剂。`
    });
  }
  if (plannedRideCarbPerHr > 80) {
    warnings.push({
      level: 'info',
      code: 'GUT_TRAINING_REQ',
      text: `骑行中碳水摄入约 ${plannedRideCarbPerHr} g/h（>80 g/h 高碳水策略），需在日常训练中提前完成 2–4 周肠道适应性训练（Gut Training），切勿比赛日首次尝试。`
    });
  }
  const naScaleNote = drinkNaScaled ? `（已按同粉比例缩放钠含量至 ${effectiveDrinkNa}mg/壶）` : '';
  if (highOsmUnresolved) {
    const resolvedByGels = (totalCarbTarget > 0 && totalCarbPlanned >= totalCarbTarget * 0.90);
    warnings.push({
      level: resolvedByGels ? 'warn' : 'err',
      code: 'HIGH_OSM_UNRESOLVED',
      text: `原冲剂浓度偏高（${drinkCarb}g/${bottleMl}ml），已强制封顶至每壶 ${effectiveDrinkCarb}g（${bottleConcPct}%，上限 ${(concLimit * 100).toFixed(0)}%）${naScaleNote}，${resolvedByGels ? '已通过能量胶/固态补齐至 ≥90% 目标。' : `当前仅 ${bottlesTotal} 壶仍不足以满足全程碳水需求（剩余 ${remCarbAfterDrink}g 需改由能量胶/固态补充或增加补水壶数）。`}`
    });
  } else if (drinkConcClamped) {
    warnings.push({
      level: 'warn',
      code: 'HIGH_OSMOLALITY',
      text: `原冲剂 ${drinkCarb}g/${bottleMl}ml 超过${isHotEnv ? '高温 6%' : ' 8%'}渗透压上限，已自动封顶至 ${carbBottles > 0 ? `每壶 ${effectiveDrinkCarb}g（${bottleConcPct}%）× ${carbBottles} 壶` : '0 壶含碳'}${waterBottles > 0 ? ` + 清水 ${waterBottles} 壶` : ''}${naScaleNote}，余量碳水已转由能量胶/固态补齐。`
    });
  }
  if (bottleConcPct > 8.0) {
    warnings.push({
      level: 'err',
      code: 'HIGH_OSMOLALITY',
      text: `水壶碳水浓度达 ${bottleConcPct}%（超过 8% 高渗警戒线），会显著延缓胃排空并加剧脱水。当前 ${bottleMl}ml 水壶建议单壶碳水 ≤ ${maxCarbPerBottle}g（理想 4–6%）。`
    });
  } else if (isHotEnv && bottleConcPct > 6.0) {
    warnings.push({
      level: 'warn',
      code: 'HOT_CONCENTRATION',
      text: `高温环境下水壶碳水浓度 ${bottleConcPct}% 偏高（炎热天气建议 ≤ 6%，${bottleMl}ml 单壶上限 ≤ ${maxCarbPerBottle}g），饮用时请注意额外补清水。`
    });
  }
  if (drinkCarbCapped && !drinkConcClamped && !highOsmUnresolved) {
    warnings.push({
      level: 'warn',
      code: 'DRINK_CARB_CAPPED',
      text: `为防止水壶冲剂碳水大幅超标，已自动拆分为：含碳水 ${carbBottles} 壶${carbBottles > 0 ? `（每壶 ${effectiveDrinkCarb}g）` : ''} + 清水 ${waterBottles} 壶（清水壶不计碳水与钠）。`
    });
  }
  const carbExcess = totalCarbPlanned - totalCarbTarget;
  const carbOverLevel = (totalCarbTarget > 0 && totalCarbPlanned > totalCarbTarget * 1.30 && carbExcess >= 25)
    ? 'err'
    : ((totalCarbTarget > 0 && totalCarbPlanned > totalCarbTarget * 1.15 && carbExcess >= 12) ? 'warn' : 'ok');
  const carbDeficit = totalCarbTarget - totalCarbPlanned;
  // NU-R5: err requires BOTH relative < 0.85 AND absolute deficit >= 15g
  const carbUnderLevel = (totalCarbTarget >= 60 && totalCarbPlanned < totalCarbTarget * 0.85 && carbDeficit >= 15)
    ? 'err'
    : ((totalCarbTarget >= 60 && totalCarbPlanned < totalCarbTarget * 0.90 && carbDeficit >= 10) ? 'warn' : 'ok');
  const carbStatusLevel = carbOverLevel !== 'ok' ? carbOverLevel : carbUnderLevel;
  if (carbOverLevel === 'err') {
    warnings.push({
      level: 'err',
      code: 'CARB_EXCESSIVE',
      text: `已配碳水 ${totalCarbPlanned}g 超过目标 ${totalCarbTarget}g 达 +${carbExcess}g（${Math.round((totalCarbPlanned / totalCarbTarget) * 100)}%），易造成胃肠负担，建议减少单份碳水克数或精简补给。`
    });
  } else if (carbOverLevel === 'warn') {
    warnings.push({
      level: 'warn',
      code: 'CARB_OVER_TARGET',
      text: `已配碳水 ${totalCarbPlanned}g 略高于目标 ${totalCarbTarget}g（+${carbExcess}g），可按骑行体感弹性处理末段补给。`
    });
  } else if (carbUnderLevel !== 'ok') {
    warnings.push({
      level: carbUnderLevel,
      code: 'UNDER_TARGET',
      text: `已配碳水 ${totalCarbPlanned}g 低于目标 ${totalCarbTarget}g（缺口 ${carbDeficit}g，仅达标 ${Math.round((totalCarbPlanned / totalCarbTarget) * 100)}%），后程易出现糖原耗竭与掉功率。建议增加水壶冲剂、能量胶或途中补给点。`
    });
  }
  if (rawSaltCaps > maxSaltCaps) {
    warnings.push({
      level: 'warn',
      code: 'SALT_CAP_CAPPED',
      text: `盐丸已按安全上限封顶至 ${maxSaltCaps} 粒（理论需求 ${rawSaltCaps} 粒），过量吞服盐丸易刺激胃黏膜，建议优先提升水壶电解质含钠量。`
    });
  }
  const naRatio = totalSodiumTarget > 0 ? totalSodiumPlanned / totalSodiumTarget : 0;
  const naExcess = totalSodiumPlanned - totalSodiumTarget;
  const nonDrinkNa = Math.round(mainGelNaTotal + caffGelCount * gelCaffNa + solidCount * solidNa + midBfSodiumMg);
  const recElecBottles = effectiveDrinkNa > 0 ? Math.max(1, Math.min(bottlesTotal, Math.round(Math.max(0, totalSodiumTarget - nonDrinkNa) / effectiveDrinkNa))) : 0;
  const naOverLevel = (totalSodiumTarget > 0 && naRatio > 1.50 && naExcess >= 500)
    ? 'err'
    : ((totalSodiumTarget > 0 && naRatio > 1.20 && naExcess >= 300) ? 'warn' : 'ok');
  if (naOverLevel === 'err') {
    const naTip = drinkNa > 0 && effectiveDrinkCarb > 0
      ? `建议先减少零碳水盐丸/纯电解质；如需减含碳水壶（仅用 ${recElecBottles} 壶电解质 + ${Math.max(0, bottlesTotal - recElecBottles)} 壶清水），须同步用能量胶补足等量碳水（约 ${effectiveDrinkCarb}g/壶）。`
      : (drinkNa > 0
        ? `建议先减少零碳水盐丸，或仅在其中 ${recElecBottles} 壶冲调电解质，其余 ${Math.max(0, bottlesTotal - recElecBottles)} 壶装清水。`
        : '建议先减少零碳水盐丸或高钠补给用量。');
    warnings.push({
      level: 'err',
      code: 'SODIUM_EXCESSIVE',
      text: `已配总钠 ${totalSodiumPlanned}mg 显著高于目标 ${totalSodiumTarget}mg（+${naExcess}mg，${Math.round(naRatio * 100)}%），可能引起口渴与胃部不适。${naTip}`
    });
  } else if (naOverLevel === 'warn') {
    const naTip = drinkNa > 0 && effectiveDrinkCarb > 0 && recElecBottles < bottlesTotal
      ? `建议先减少零碳水盐丸/纯电解质；如需减含碳水壶，须同步用能量胶补足等量碳水（约 ${effectiveDrinkCarb}g/壶）。`
      : (drinkNa > 0 && recElecBottles < bottlesTotal
        ? `建议先减少零碳水盐丸，或改配 ${recElecBottles} 壶电解质 + ${bottlesTotal - recElecBottles} 壶清水。`
        : '');
    warnings.push({
      level: 'warn',
      code: 'SODIUM_OVER_TARGET',
      text: `已配总钠 ${totalSodiumPlanned}mg 偏高于目标 ${totalSodiumTarget}mg（+${naExcess}mg）。${naTip}`
    });
  }
  if (eahCapTriggered) {
    warnings.push({ level: 'warn', code: 'EAH_CAP', text: `理论出汗需水量超过 1000 ml/h，已按运动医学安全上限封顶至 1000 ml/h（避免过量饮水引发低钠血症 EAH），请配合外部泼水降温与足量补钠。` });
  }
  if (isIndoor && cfg.indoorCaffEnabled && (+cfg.indoorStartHour || 0) >= 15) {
    warnings.push({ level: 'warn', code: 'EVENING_CAFF', text: `室内开骑时间为 ${cfg.indoorStartHour}:00（15:00 以后），咖啡因半衰期约 5–6 小时，可能严重损害今晚深睡与 HRV 恢复。` });
  }
  if (caffTotalMg > maxSafeCaffMg) {
    warnings.push({ level: 'err', code: 'CAFF_LIMIT', text: `计划咖啡因总量 ${caffTotalMg} mg 超过体重安全上限（${wKg}kg × 5mg = ${maxSafeCaffMg}mg），建议减少咖啡因胶支数。` });
  }
  if (isRace) {
    warnings.push({ level: 'info', code: 'REACTIVE_HYPO', text: `防反应性低血糖：发枪前 30–60 分钟禁止摄入高 GI 纯糖；如需起跑胶，请安排在发枪前 10–15 分钟内服用。` });
    if (raceBfFatG > 20) {
      warnings.push({ level: 'warn', code: 'RACE_BF_FAT', text: `赛前早餐脂肪约 ${raceBfFatG.toFixed(1)}g 偏高，发枪前可能延缓胃排空，建议精简高脂食物。` });
    }
  }
  if (isIndoor && cfg.mealGap === '>3h_fasted') {
    warnings.push({ level: 'info', code: 'FASTED_PRERIDE', text: `距上顿正餐超过 3 小时（空腹/低肝糖原状态）：已自动安排开骑前 15–20 分钟预补 ${preRideCarbG}g 快碳，并将首次骑行补给提前至第 15 分钟。` });
  }
  if (midBfActive) {
    warnings.push({ level: 'info', code: 'MID_BF_PAUSE', text: `途中早餐已自动扣除 ${midBfCarbG}g 碳水并计入 ${midBfSodiumMg}mg 钠；早餐后 ${midBfPauseMin} 分钟内暂停能量胶提示，重新出发后请先 Z1–Z2 缓骑 15 分钟助消化。` });
  }
  if (zone === 'Z5+' && cfg.solid.enabled && durationMin >= 75) {
    warnings.push({ level: 'info', code: 'Z5_NO_SOLID', text: `Z5+ 极高强度下咀嚼固态食物易呛咳且胃部血流极低，已自动将固态补给占比归零（全液体/能量胶）。` });
  }
  if (cfg.saltySweat) {
    warnings.push({ level: 'info', code: 'SALTY_SWEAT', text: `已启用高盐出汗体质（+300 mg/L 钠，目标 ${sodiumMgPerL} mg/L），盐丸已按水壶+补给品含钠后的真实缺口自动配平。` });
  }

  // 10. Step-by-Step Feeding Timeline
  const timeline = [];
  const kmAt = m => (isIndoor || distKm <= 0 || m <= 0) ? '' : `${Math.round((m / durationMin) * distKm)} km`;

  if (isRace) {
    timeline.push({ min: -preHours * 60, timeStr: `T-${preHours}h`, km: '赛前', tag: '早餐', title: `赛前早餐确认（${raceBfCarbG}g / 目标 ${raceBfTargetG}g 碳水）`, detail: raceBfPicked.length ? raceBfPicked.join(' + ') : '请在左侧勾选并确认赛前早餐', carb: 0, sodium: 0, isPre: true });
    timeline.push({ min: -10, timeStr: 'T-10m', km: '起跑线', tag: '起跑', title: '发枪前 10–15 分钟：小口饮水 150ml（可选起跑胶）', detail: '避开赛前 30–60 分钟高 GI 窗口，防反应性低血糖', carb: 0, sodium: 0, isPre: true });
  } else if (preRideCarbG > 0) {
    timeline.push({ min: -15, timeStr: 'T-15m', km: '开骑前', tag: '预补', title: `空腹预补快碳 ${preRideCarbG}g（半根香蕉 / 1支普通胶 / 运动饮料）`, detail: '快速拉起血糖与肝糖原，防止中段掉功率', carb: preRideCarbG, sodium: 50, isPre: true });
  }

  if (midBfActive) {
    timeline.push({ min: midBfMin, timeStr: fmtT(midBfMin), km: kmAt(midBfMin), tag: '早餐站', title: `途中早餐休整（约 ${midBfCarbG}g 碳水 · ${midBfSodiumMg}mg 钠）`, detail: `餐后 ${midBfPauseMin} 分钟内不吃胶；重新出发前 15 分钟保持 Z1–Z2 缓骑`, carb: midBfCarbG, sodium: midBfSodiumMg });
  }

  if (midBfActive && droppedForMidBfCount > 0) {
    warnings.push({
      level: 'warn',
      code: 'MID_BF_LATE_CANCEL',
      text: `途中早餐时间偏晚（餐后停胶窗至 ${fmtT(midBfMin + midBfPauseMin)}），已取消 ${droppedForMidBfCount} 项餐后停胶窗内的晚段能量胶/固态/咖啡因补给，并已从总碳水、总钠与打包清单全额回扣。`
    });
  }
  if (droppedForGelGapCount > 0) {
    warnings.push({
      level: 'warn',
      code: 'GEL_GAP_DROPPED',
      text: `受 15 分钟最小间隔约束，${droppedForGelGapCount} 项补给未能排入时间轴，已从总碳水、总钠与打包清单全额回扣。`
    });
  }

  if (saltCapCount > 0) {
    const saltStep = durationMin / (saltCapCount + 1);
    for (let i = 1; i <= saltCapCount; i++) {
      const st = clampN(Math.round(i * saltStep), 25, durationMin - 15);
      fuelEvents.push({ min: st, tag: '盐丸', title: `盐丸 ×1（+${saltNa}mg 钠）`, detail: `补足汗钠缺口，配 150ml 水吞服`, carb: 0, sodium: saltNa });
    }
  }

  // NU-02: Reconcile bottled carb & sodium directly in the timeline
  if (mixedBottles > 0) {
    const stepB = durationMin / (mixedBottles + 1);
    let remDrinkCarb = drinkCarbTotal;
    let remDrinkNa = drinkSodiumTotal;
    for (let i = 1; i <= mixedBottles; i++) {
      const bt = clampN(Math.round(i * stepB), 15, durationMin - 5);
      const isLast = i === mixedBottles;
      const bCarb = isLast ? remDrinkCarb : Math.round(effectiveDrinkCarb);
      const bNa = isLast ? remDrinkNa : Math.round(effectiveDrinkNa);
      remDrinkCarb -= bCarb;
      remDrinkNa -= bNa;
      fuelEvents.push({
        min: bt,
        tag: '水壶饮用',
        title: `第 ${i} 壶${carbBottles > 0 ? '碳水冲剂' : '电解质水'}饮完（${drinkLabel} · ${bottleMl}ml）`,
        detail: `含 ${bCarb}g 碳水 · ${bNa}mg 钠（按每 15–20 分钟 2–3 大口节奏分次饮完）`,
        carb: bCarb,
        sodium: bNa
      });
    }
  }

  if (refillStops > 0) {
    const refStep = durationMin / (refillStops + 1);
    for (let i = 1; i <= refillStops; i++) {
      const rt = Math.round(i * refStep);
      fuelEvents.push({ min: rt, tag: '补水点', title: `第 ${i} 次补水 / 冲调电解质（${bottleMl}ml）`, detail: `按每小时 ${fluidPerHr}ml 节奏饮用（补水操作本身不重复计碳/钠）`, carb: 0, sodium: 0 });
    }
  }

  fuelEvents.forEach(ev => {
    timeline.push({ ...ev, timeStr: fmtT(ev.min), km: kmAt(ev.min) });
  });

  if (fuelEvents.length === 0) {
    timeline.push({ min: 20, timeStr: '00:20', km: kmAt(20), tag: '补水', title: `纯清水补水`, detail: `本场无需额外吃胶或电解质，保持每 15–20 分钟小口饮水（约 ${fluidPerHr}ml/h）`, carb: 0, sodium: 0 });
  }

  timeline.sort((a, b) => a.min - b.min);
  let cumCarb = 0, cumNa = 0;
  timeline.forEach(item => {
    if (!item.isPre) {
      cumCarb += item.carb || 0;
      cumNa += item.sodium || 0;
      item.cumCarb = cumCarb;
      item.cumSodium = cumNa;
    }
  });

  // 11. Post-Ride 30-Min Recovery (NU-10: real net deficit with no forced 300ml floor)
  const hourlyDeficitMl = Math.max(0, rawFluidPerHr - fluidPerHr) + fluidPerHr * 0.15;
  const estNetDeficitMl = clampN(Math.round(hourlyDeficitMl * hours), 0, Math.round(wKg * 30));
  const isLowSweatShort = estNetDeficitMl <= 150;
  const postFluidMl = clampN(Math.round((estNetDeficitMl * 1.25) / 50) * 50, 0, 3000);
  const postFluidHours = isLowSweatShort ? 1 : Math.max(2, Math.min(4, Math.ceil(postFluidMl / 650)));
  const fluidGuide = isLowSweatShort
    ? `预估净脱水较低（约 ${estNetDeficitMl} ml），按口渴/正餐补水即可；若出汗明显，再以「骑前后体重差 × 1.25–1.5 L/kg」为准。`
    : `补液以「骑前后体重差 × 1.25–1.5 L/kg（分 ${postFluidHours}h、单小时 ≤ 800 ml 含钠液体）」为第一依据；未称重时参考约 ${postFluidMl} ml（预估净脱水 ${estNetDeficitMl} ml）。`;

  let recovery;
  if (durationMin >= 120 || (durationMin >= 90 && (zone === 'Z4' || zone === 'Z5+')) || estKj >= 1200) {
    const cg = Math.round(wKg * 1.1);
    recovery = {
      tier: 'high',
      level: '高优先级糖原回补',
      carbG: cg,
      proteinG: 25,
      fluidMl: postFluidMl,
      fluidHours: postFluidHours,
      estNetDeficitMl,
      note: `骑后 30 分钟黄金窗口：尽快摄入约 ${cg}g 快碳（1.1 g/kg）+ 25g 优质蛋白。${fluidGuide}`
    };
  } else if ((durationMin >= 60 && (zone === 'Z4' || zone === 'Z5+')) || (durationMin >= 75 && zone === 'Z3') || estKj >= 750) {
    const cg = Math.round(wKg * 0.75);
    recovery = {
      tier: 'mid',
      level: '中优先级恢复补给',
      carbG: cg,
      proteinG: 22,
      fluidMl: postFluidMl,
      fluidHours: postFluidHours,
      estNetDeficitMl,
      note: `中高负荷训练：骑后 45 分钟内补充约 ${cg}g 碳水（0.75 g/kg）+ 22g 蛋白。${fluidGuide}`
    };
  } else {
    const cg = Math.round(wKg * 0.6);
    recovery = {
      tier: 'regular',
      level: '常规恢复补给',
      carbG: cg,
      proteinG: 20,
      fluidMl: postFluidMl,
      fluidHours: postFluidHours,
      estNetDeficitMl,
      note: `常规/短时训练：正常衔接下一顿均衡正餐即可（约 ${cg}g 碳水 + 20g 蛋白）。${fluidGuide}`
    };
  }

  // 12. Top-Tube Sticker Plain Text
  const modeName = { indoor: '室内', outdoor: '室外', race: '比赛' }[mode];
  const bottleStickerTxt = carryExceeded
    ? `随车${carryLimitPerLeg}壶(需补水≥${minRefillStops}次,共${bottlesTotal}份)`
    : (drinkCarb > 0 && waterBottles > 0
      ? `水壶×${bottlesPerLeg}(含碳水${carbBottles}壶+清水${waterBottles}壶)`
      : `水壶×${bottlesPerLeg}(共${bottlesTotal}壶)`);
  const stickerLines = [
    `[CP 上管补给贴纸 · ${modeName} ${fmtT(durationMin)}${distKm > 0 ? ` / ${distKm}km` : ''} / ${zone}]`,
    `目标: ${carbPerHr}g/h碳水 · ${fluidPerHr}ml/h水 · ${sodiumPerHr}mg/h钠`,
    `携带: 主力胶×${mainGelCount}${spareGelCount ? `(+1备)` : ''}${caffGelCount ? ` 咖啡因胶×${caffGelCount}` : ''}${solidCount ? ` 固态×${solidCount}` : ''}${saltCapCount ? ` 盐丸×${saltCapCount}` : ''} ${bottleStickerTxt}`,
    '--- 时间轴 ---',
    ...timeline.filter(x => !x.isPre || x.min >= -20).map(x => `${x.timeStr}${x.km ? `(${x.km})` : ''} ${x.title}`)
  ];

  const mainCarbGForRatio = mainGelCount === 0.5 ? Math.round(gelMainCarb * 0.5) : Math.round(mainGelCount * gelMainCarb);
  const caffCarbGForRatio = Math.round(caffGelCount * gelCaffCarb);
  const drinkCarbGForRatio = Math.round(carbBottles * effectiveDrinkCarb);
  const solidCarbGForRatio = Math.round(solidCount * solidCarb);
  const totalExoCarbG = mainCarbGForRatio + caffCarbGForRatio + drinkCarbGForRatio + solidCarbGForRatio;
  const dualExoCarbG = (cfg.gelMain.dual ? mainCarbGForRatio : 0) + (cfg.gelCaff.dual ? caffCarbGForRatio : 0) + (cfg.drink.dual ? drinkCarbGForRatio : 0) + (['banana', 'chews'].includes(cfg.solid.preset) ? solidCarbGForRatio : 0);
  const exoDualRatio = totalExoCarbG > 0 ? +(dualExoCarbG / totalExoCarbG).toFixed(2) : (cfg.gelMain.dual ? 1 : 0);
  const carbCapPerHr = exoDualRatio > 0 ? Math.min(90, Math.round(60 + 30 * exoDualRatio)) : 60;

  return {
    mode, zone, durationMin, autoDurMin, distKm, elevM, avgSpeed, estKj,
    carbPerHr, totalCarbTarget, totalCarbPlanned, carbOverLevel, carbUnderLevel, carbStatusLevel, preRideCarbG, sglt1PerHr, plannedRideCarbPerHr,
    exoDualRatio, carbCapPerHr,
    fluidPerHr, totalFluidMl, carriedFluidMl, bottleMl, bottlesTotal, bottlesPerLeg, carryLimitPerLeg, carryExceeded, minRefillStops, refillStops,
    bottleConcPct, maxCarbPerBottle, carbBottles, mixedBottles, waterBottles, effectiveDrinkCarb, drinkConcClamped, highOsmUnresolved,
    sodiumMgPerL, sodiumPerHr, drinkSodiumTotal, totalSodiumTarget, totalSodiumPlanned, naOverLevel, recElecBottles,
    caffTotalMg, maxSafeCaffMg,
    packing: {
      mainGel: { count: mainGelCount, spare: spareGelCount, label: gelLabel, carb: gelMainCarb, sodium: gelMainNa },
      caffGel: { count: caffGelCount, label: caffLabel, carb: gelCaffCarb, sodium: gelCaffNa, caff: gelCaffMg },
      drink: { bottlesTotal, bottlesPerLeg, carryLimitPerLeg, carryExceeded, minRefillStops, carbBottles, mixedBottles, waterBottles, bottleMl, label: drinkLabel, carb: effectiveDrinkCarb, rawCarb: drinkCarb, sodium: effectiveDrinkNa, rawSodium: drinkNa, naScaled: drinkNaScaled, concPct: bottleConcPct },
      saltCap: { count: saltCapCount, maxSaltCaps, sodium: saltNa },
      solid: { count: solidCount, label: solidLabel, carb: solidCarb, sodium: solidNa }
    },
    midBreakfast: { active: midBfActive, min: midBfMin, pauseMin: midBfPauseMin, carbG: midBfCarbG, sodiumMg: midBfSodiumMg },
    raceBreakfast: { preHours, targetG: raceBfTargetG, actualG: raceBfCarbG, pct: raceBfPct, proteinG: +raceBfProtG.toFixed(1), fatG: +raceBfFatG.toFixed(1) },
    warnings,
    timeline,
    recovery,
    stickerText: stickerLines.join('\n')
  };
}

let _lastFuelingPlan = null;
let _prevFuelingConfig = null;
let _lastValidAiProposal = null;

function getFuelingPantry() {
  if (Array.isArray(STATE.fuelingPantry) && STATE.fuelingPantry.length > 0) {
    STATE._pantryInit = true;
    return STATE.fuelingPantry;
  }
  if (STATE._pantryInit && Array.isArray(STATE.fuelingPantry)) {
    return STATE.fuelingPantry;
  }
  STATE.fuelingPantry = typeof defaultFuelingPantry === 'function' ? defaultFuelingPantry() : [];
  STATE._pantryInit = true;
  return STATE.fuelingPantry;
}

const PANTRY_CAT_LABELS = {
  gel: '主力胶',
  caff_gel: '咖啡因胶',
  drink: '冲剂',
  salt: '盐丸',
  solid: '固态'
};

function renderFuelingPantry() {
  const listEl = document.getElementById('fuel-pantry-list');
  const metaEl = document.getElementById('fuel-pantry-meta');
  const pantry = getFuelingPantry();
  const totalStock = pantry.reduce((s, it) => s + (Number(it.stock) || 0), 0);
  if (metaEl) metaEl.textContent = `${pantry.length} 款 SKU · 总库存 ${totalStock} 份`;
  if (!listEl) return;
  if (!pantry.length) {
    listEl.innerHTML = '<div class="text-[11px] text-[#8B949E] py-2 text-center">暂无补给品，请点击下方「+ 添加补给品」。</div>';
    return;
  }
  listEl.innerHTML = pantry.map(sku => {
    const catLbl = PANTRY_CAT_LABELS[sku.category] || sku.category;
    return `<div class="flex flex-wrap items-center justify-between gap-2 bg-[#151A21] border border-[#262E3A] rounded px-2 py-1.5 text-[11px]">
      <div class="min-w-0 flex-1">
        <div class="flex flex-wrap items-center gap-1.5">
          <span class="px-1.5 py-0.5 rounded bg-[#0B0E11] border border-[#262E3A] text-[10px] text-[#00A8E8] font-semibold">${esc(catLbl)}</span>
          <span class="text-[#F3F4F6] font-semibold truncate">${esc(sku.name)}</span>
          ${sku.dual ? '<span class="px-1 py-0.5 rounded bg-[#2ECC71]/15 text-[#2ECC71] text-[9px] font-mono">1:0.8</span>' : ''}
        </div>
        <div class="text-[10px] font-mono text-[#8B949E] mt-0.5">${Number.isFinite(Number(sku.carb)) ? Number(sku.carb) : 0}g碳水 · ${Number.isFinite(Number(sku.sodium)) ? Number(sku.sodium) : 0}mg钠${Number(sku.caff) > 0 ? ` · ${Number(sku.caff)}mg咖啡因` : ''} · 库存 ${Number.isFinite(Number(sku.stock)) ? Math.max(0, Math.round(Number(sku.stock))) : 0} · ¥${Number.isFinite(Number(sku.price)) ? (Math.round(Number(sku.price) * 10) / 10) : 0}</div>
      </div>
      <div class="flex items-center gap-1 shrink-0">
        <button type="button" data-pantry-apply="${esc(sku.id)}" class="px-2 py-1 rounded bg-[#007CC3]/20 hover:bg-[#007CC3]/40 text-[#00A8E8] text-[10px] font-semibold transition">设为当前槽位</button>
        <button type="button" data-pantry-del="${esc(sku.id)}" class="px-2 py-1 rounded bg-[#E74C3C]/15 hover:bg-[#E74C3C]/35 text-[#E74C3C] text-[10px] font-semibold transition">删除</button>
      </div>
    </div>`;
  }).join('');

  listEl.querySelectorAll('[data-pantry-apply]').forEach(btn => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.pantryApply;
      const sku = getFuelingPantry().find(x => x.id === id);
      if (!sku) return;
      STATE.fuelingConfig = mergeFuelingConfig(STATE.fuelingConfig);
      if (sku.category === 'gel') {
        STATE.fuelingConfig.gelMain = { ...STATE.fuelingConfig.gelMain, carb: sku.carb, sodium: sku.sodium, dual: !!sku.dual };
      } else if (sku.category === 'caff_gel') {
        STATE.fuelingConfig.gelCaff = { ...STATE.fuelingConfig.gelCaff, enabled: true, carb: sku.carb, sodium: sku.sodium, caff: sku.caff, dual: !!sku.dual };
      } else if (sku.category === 'drink') {
        STATE.fuelingConfig.drink = { ...STATE.fuelingConfig.drink, carb: sku.carb, sodium: sku.sodium, dual: !!sku.dual };
      } else if (sku.category === 'salt') {
        STATE.fuelingConfig.saltCap = { ...STATE.fuelingConfig.saltCap, enabled: true, sodium: Math.max(50, sku.sodium || 250) };
      } else if (sku.category === 'solid') {
        STATE.fuelingConfig.solid = { ...STATE.fuelingConfig.solid, enabled: true, carb: sku.carb, sodium: sku.sodium };
      }
      saveState();
      renderFuelingTab();
      toast(`已将「${sku.name}」设为当前${PANTRY_CAT_LABELS[sku.category] || ''}槽位`, 'ok');
    });
  });

  listEl.querySelectorAll('[data-pantry-del]').forEach(btn => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.pantryDel;
      STATE._pantryInit = true;
      STATE.fuelingPantry = getFuelingPantry().filter(x => x.id !== id);
      saveState();
      renderFuelingTab();
      toast('已从补给库删除该 SKU', 'info');
    });
  });
}

function validateAiFuelingProposal(parsed, plan, pantry) {
  const violations = [];
  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.items)) {
    return {
      ok: false,
      violations: [{ code: 'INVALID_JSON', label: '格式无效', detail: '未返回有效的 items 数组 JSON 结构' }],
      summary: null
    };
  }
  if (parsed.items.length === 0) {
    return {
      ok: false,
      violations: [{ code: 'EMPTY_PROPOSAL', label: '空方案', detail: 'AI 未返回任何补给条目' }],
      summary: null
    };
  }
  const skuMap = new Map((Array.isArray(pantry) ? pantry : []).map(s => [String(s.id), s]));
  const usedBySku = new Map();
  const gelTimes = [];
  let totalCarbG = 0, dualCarbG = 0, totalSodiumMg = 0, totalCaffMg = 0, totalSaltQty = 0;
  const cleanItems = [];

  for (const raw of parsed.items) {
    if (!raw || typeof raw !== 'object') {
      violations.push({ code: 'BAD_ITEM', label: '条目格式错误', detail: '存在非对象的补给条目' });
      continue;
    }
    const skuId = String(raw.skuId || '');
    const sku = skuMap.get(skuId);
    if (!sku) {
      violations.push({ code: 'UNKNOWN_SKU', label: '未知 SKU', detail: `补给库中不存在 skuId="${skuId.slice(0, 24)}"` });
      continue;
    }
    const qty = Number(raw.qty);
    const slotMin = Number(raw.slotMin);
    if (!Number.isFinite(qty) || !Number.isInteger(qty) || qty < 0) {
      violations.push({ code: 'BAD_QTY', label: '数量非法', detail: `${sku.name} 数量须为非负整数` });
      continue;
    }
    const maxItemQty = sku.category === 'salt' ? 12 : 24;
    if (qty > maxItemQty) {
      violations.push({ code: 'QTY_OVER_LIMIT', label: '单品数量超限', detail: `${sku.name} 数量 ${qty} 超过单次上限 ${maxItemQty}（库存 0=不限也受合理上限约束）` });
    }
    if (!Number.isFinite(slotMin) || slotMin < 0 || slotMin > plan.durationMin) {
      violations.push({ code: 'BAD_TIME', label: '时间越界', detail: `${sku.name} 时间 ${slotMin}m 超出 [0, ${plan.durationMin}]m` });
      continue;
    }
    const prevUsed = usedBySku.get(skuId) || 0;
    const nextUsed = prevUsed + qty;
    usedBySku.set(skuId, nextUsed);
    if (sku.stock > 0 && nextUsed > sku.stock) {
      violations.push({ code: 'STOCK_EXCEEDED', label: '库存不足', detail: `${sku.name} 需要 ${nextUsed} 份，超过库存 ${sku.stock}` });
    }
    if (sku.category === 'salt' && qty > 0) {
      totalSaltQty += qty;
    }
    if (plan.zone === 'Z5+' && sku.category === 'solid' && qty > 0) {
      violations.push({ code: 'SOLID_IN_Z5', label: 'Z5+ 不建议固态', detail: `${sku.name} 属于固态补给，Z5+ 高强度不建议食用` });
    }
    if (sku.category === 'caff_gel' && qty > 0 && slotMin > plan.durationMin - 25) {
      violations.push({ code: 'CAFF_TOO_LATE', label: '咖啡因时间过晚', detail: `${sku.name} 安排在 ${slotMin}m，距结束不足 25 分钟（须 ≤ ${Math.max(0, plan.durationMin - 25)}m）` });
    }
    if ((sku.category === 'gel' || sku.category === 'caff_gel') && qty > 0) {
      const expandN = Math.min(qty, 30);
      for (let k = 0; k < expandN; k++) gelTimes.push(slotMin);
    }
    totalCarbG += sku.carb * qty;
    if (sku.dual) dualCarbG += sku.carb * qty;
    totalSodiumMg += sku.sodium * qty;
    totalCaffMg += sku.caff * qty;
    cleanItems.push({ skuId, sku, qty, slotMin });
  }

  if (totalSaltQty > 12) {
    violations.push({ code: 'SALT_OVER_LIMIT', label: '盐丸超安全上限', detail: `总计 ${totalSaltQty} 粒盐丸，超过单次安全上限 12 粒` });
  }

  gelTimes.sort((a, b) => a - b);
  for (let i = 1; i < gelTimes.length; i++) {
    if (gelTimes[i] - gelTimes[i - 1] < 15) {
      violations.push({ code: 'GEL_GAP_SHORT', label: '胶间隔不足 15m', detail: `${gelTimes[i - 1]}m 与 ${gelTimes[i]}m 两次能量胶间隔仅 ${gelTimes[i] - gelTimes[i - 1]}m` });
      break;
    }
  }

  const hrs = Math.max(0.5, plan.durationMin / 60);
  const carbPerHr = Math.round(totalCarbG / hrs);
  const sodiumPerHr = Math.round(totalSodiumMg / hrs);
  const dualRatio = totalCarbG > 0 ? +(dualCarbG / totalCarbG).toFixed(2) : 0;
  const carbCapPerHr = dualRatio > 0 ? Math.min(90, Math.round(60 + 30 * dualRatio)) : 60;

  if (carbPerHr > carbCapPerHr) {
    violations.push({ code: 'CARB_OVER_CAP', label: `超出${dualRatio > 0 ? '双源' : '单源'}参考上限`, detail: `方案约 ${carbPerHr} g/h，高于训练参考上限 ${carbCapPerHr} g/h` });
  }
  if (plan.totalCarbTarget >= 40 && totalCarbG < plan.totalCarbTarget * 0.70) {
    violations.push({ code: 'CARB_UNDER_TARGET', label: '总碳水严重不足', detail: `方案仅 ${totalCarbG}g，低于目标 ${plan.totalCarbTarget}g 的 70%（≥${Math.ceil(plan.totalCarbTarget * 0.70)}g）` });
  }
  if (plan.totalSodiumTarget > 0 && totalSodiumMg > Math.max(2500, plan.totalSodiumTarget * 1.5)) {
    violations.push({ code: 'SODIUM_OVER_CAP', label: '总钠超安全上限', detail: `方案总钠 ${totalSodiumMg}mg 超过上限 ${Math.round(Math.max(2500, plan.totalSodiumTarget * 1.5))}mg` });
  }
  if (totalCaffMg > plan.maxSafeCaffMg) {
    violations.push({ code: 'CAFF_OVER_LIMIT', label: '超过咖啡因安全值', detail: `总量 ${totalCaffMg} mg 超过体重上限 ${plan.maxSafeCaffMg} mg` });
  }

  return {
    ok: violations.length === 0,
    violations,
    summary: { totalCarbG, carbPerHr, dualRatio, carbCapPerHr, totalSodiumMg, sodiumPerHr, totalCaffMg, items: cleanItems }
  };
}

function syncFuelingInputsFromState() {
  const cfg = mergeFuelingConfig(STATE.fuelingConfig);
  STATE.fuelingConfig = cfg;
  const isIndoor = cfg.mode === 'indoor';
  const isOutdoor = cfg.mode === 'outdoor';
  const isRace = cfg.mode === 'race';
  document.querySelectorAll('#fuel-mode-group [data-fuel-mode]').forEach(btn => {
    const on = btn.dataset.fuelMode === cfg.mode;
    btn.className = on
      ? 'gc-tap px-3 py-1.5 rounded text-xs font-semibold bg-[#007CC3] text-white transition'
      : 'gc-tap px-3 py-1.5 rounded text-xs font-semibold text-[#8B949E] hover:text-[#F3F4F6] transition';
  });
  const tagEl = document.getElementById('fuel-mode-tag');
  if (tagEl) tagEl.textContent = cfg.mode.toUpperCase();
  const invSum = document.getElementById('fuel-inv-summary');
  if (invSum) {
    const g = cfg.gelMain || {};
    const d = cfg.drink || {};
    const gc = cfg.gelCaff || {};
    const sc = cfg.saltCap || {};
    const s = cfg.solid || {};
    const pantry = getFuelingPantry();
    const totalStock = pantry.reduce((acc, it) => acc + (Number(it.stock) || 0), 0);
    invSum.textContent = `主力胶 ${g.carb || 0}g/${g.sodium || 0}mg${g.dual ? '(1:0.8)' : ''}${gc.enabled ? ` · 咖啡因胶 ${gc.carb || 0}g/${gc.caff || 0}mg` : ''} · 冲剂 ${d.carb || 0}g/${d.sodium || 0}mg${sc.enabled ? ' · 盐丸开启' : ''}${s.enabled ? ` · 固态 ${s.carb || 0}g` : ''} · 补给库 ${pantry.length} 款/${totalStock} 份`;
  }
  const dualHint = document.getElementById('fuel-dual-ratio-hint');
  if (dualHint) {
    const drRatio = (STATE.durabilitySim && STATE.durabilitySim.exoDualRatio != null)
      ? STATE.durabilitySim.exoDualRatio
      : (_lastFuelingPlan ? _lastFuelingPlan.exoDualRatio : (cfg.gelMain && cfg.gelMain.dual ? 1 : 0));
    const effCap = drRatio > 0 ? Math.min(90, Math.round(60 + 30 * drRatio)) : 60;
    dualHint.textContent = drRatio > 0
      ? `实际双源占比 ${Math.round(drRatio * 100)}% → 外源上限 ${effCap} g/h`
      : '当前单源 → 外源上限 60 g/h';
  }
  const undoBtn = document.getElementById('btn-fuel-ai-undo');
  if (undoBtn) undoBtn.classList.toggle('hidden', !_prevFuelingConfig && !STATE.activeAiFuelingPlan);
  const aiActiveBanner = document.getElementById('fuel-ai-active-banner');
  if (aiActiveBanner) aiActiveBanner.classList.toggle('hidden', !STATE.activeAiFuelingPlan);
  const fuelAiBar = document.getElementById('fuel-ai-bar');
  if (fuelAiBar) fuelAiBar.classList.toggle('hidden', typeof isLlmEnabled !== 'function' || !isLlmEnabled());
  const pIn = document.getElementById('fuel-panel-indoor');
  const pOut = document.getElementById('fuel-panel-outdoor-race');
  const bfMid = document.getElementById('fuel-mid-bf-box');
  const bfMidFields = document.getElementById('fuel-mid-bf-fields');
  const bfRace = document.getElementById('fuel-race-bf-box');
  const spWrap = document.getElementById('fuel-spare-wrap');
  if (pIn) pIn.classList.toggle('hidden', !isIndoor);
  if (pOut) pOut.classList.toggle('hidden', isIndoor);
  if (bfMid) bfMid.classList.toggle('hidden', !isOutdoor);
  if (bfMidFields) bfMidFields.classList.toggle('hidden', !cfg.midBreakfast);
  if (bfRace) bfRace.classList.toggle('hidden', !isRace);
  if (spWrap) spWrap.classList.toggle('hidden', isIndoor);

  setValSafe('fuel-in-dur', cfg.indoorDurMin);
  setValSafe('fuel-in-zone', cfg.indoorZone);
  setValSafe('fuel-in-heat', cfg.indoorHeat);
  setValSafe('fuel-in-mealgap', cfg.mealGap);
  setValSafe('fuel-in-hour', cfg.indoorStartHour);
  const inCaff = document.getElementById('fuel-in-caff'); if (inCaff) inCaff.checked = !!cfg.indoorCaffEnabled;

  setValSafe('fuel-out-dist', cfg.distanceKm > 0 ? cfg.distanceKm : '');
  setValSafe('fuel-out-elev', cfg.elevationM);
  setValSafe('fuel-out-speed', cfg.avgSpeedKmh);
  setValSafe('fuel-out-zone', cfg.zone);
  setValSafe('fuel-out-temp', cfg.temp);
  setValSafe('fuel-out-sweat', cfg.sweatRate);
  setValSafe('fuel-bottle-ml', cfg.bottleMl);
  setValSafe('fuel-carry-limit', cfg.carryLimitPerLeg || 2);
  setValSafe('fuel-refill-stops', cfg.refillStops);
  setValSafe('fuel-dur-override', cfg.durationOverrideMin || '');
  const saltyEl = document.getElementById('fuel-salty-sweat'); if (saltyEl) saltyEl.checked = !!cfg.saltySweat;
  const spareEl = document.getElementById('fuel-spare-gel'); if (spareEl) spareEl.checked = !!cfg.carrySpareGel;

  const midEn = document.getElementById('fuel-mid-bf-en'); if (midEn) midEn.checked = !!cfg.midBreakfast;
  setValSafe('fuel-mid-bf-min', cfg.midBreakfastMin);
  setValSafe('fuel-mid-bf-type', cfg.midBreakfastType);
  setValSafe('fuel-mid-bf-carb', cfg.midBreakfastCarb);
  setValSafe('fuel-race-pre-hrs', cfg.racePreHours);

  setValSafe('fuel-gel-main-preset', cfg.gelMain.preset);
  setValSafe('fuel-gel-main-carb', cfg.gelMain.carb);
  setValSafe('fuel-gel-main-na', cfg.gelMain.sodium);
  const gmDual = document.getElementById('fuel-gel-main-dual'); if (gmDual) gmDual.checked = !!cfg.gelMain.dual;

  const gcEn = document.getElementById('fuel-gel-caff-en'); if (gcEn) gcEn.checked = !!cfg.gelCaff.enabled;
  setValSafe('fuel-gel-caff-preset', cfg.gelCaff.preset);
  setValSafe('fuel-gel-caff-carb', cfg.gelCaff.carb);
  setValSafe('fuel-gel-caff-na', cfg.gelCaff.sodium);
  setValSafe('fuel-gel-caff-mg', cfg.gelCaff.caff);

  setValSafe('fuel-drink-preset', cfg.drink.preset);
  setValSafe('fuel-drink-carb', cfg.drink.carb);
  setValSafe('fuel-drink-na', cfg.drink.sodium);
  const drDual = document.getElementById('fuel-drink-dual'); if (drDual) drDual.checked = !!cfg.drink.dual;

  const scEn = document.getElementById('fuel-salt-en'); if (scEn) scEn.checked = !!cfg.saltCap.enabled;
  setValSafe('fuel-salt-preset', cfg.saltCap.preset);
  setValSafe('fuel-salt-na', cfg.saltCap.sodium);

  const solEn = document.getElementById('fuel-solid-en'); if (solEn) solEn.checked = !!cfg.solid.enabled;
  setValSafe('fuel-solid-preset', cfg.solid.preset);
  setValSafe('fuel-solid-carb', cfg.solid.carb);
  setValSafe('fuel-solid-na', cfg.solid.sodium);
}

function renderFuelingTab() {
  const sec = document.getElementById('tab-fueling');
  if (!sec) return;
  syncFuelingInputsFromState();
  const wKg = +(STATE.settings && STATE.settings.weight) || 68;
  const ftp = +(STATE.settings && STATE.settings.ftp) || 180;
  const athPill = document.getElementById('fuel-athlete-pill');
  if (athPill) athPill.textContent = `${wKg}kg · FTP ${ftp}W`;

  const plan = calcFuelingPlan(STATE.fuelingConfig, wKg, ftp);
  _lastFuelingPlan = plan;
  const dualHintLive = document.getElementById('fuel-dual-ratio-hint');
  if (dualHintLive) {
    const effCap = plan.exoDualRatio > 0 ? Math.min(90, Math.round(60 + 30 * plan.exoDualRatio)) : 60;
    dualHintLive.textContent = plan.exoDualRatio > 0
      ? `实际双源占比 ${Math.round(plan.exoDualRatio * 100)}% → 外源上限 ${effCap} g/h`
      : '当前单源 → 外源上限 60 g/h';
  }
  renderFuelingPantry();

  const rbfProg = document.getElementById('fuel-race-bf-progress');
  const rbfList = document.getElementById('fuel-race-bf-list');
  if (rbfProg && rbfList && plan.mode === 'race') {
    const rb = plan.raceBreakfast;
    const barW = Math.min(100, rb.pct);
    const barCol = rb.pct >= 85 && rb.pct <= 120 ? 'bg-[#2ECC71]' : (rb.pct > 120 ? 'bg-[#F39C12]' : 'bg-[#007CC3]');
    rbfProg.innerHTML = `
      <div class="flex items-center justify-between text-[11px] font-mono">
        <span class="text-[#F3F4F6]">已选碳水 <b class="text-[#2ECC71]">${rb.actualG}g</b> / 目标 <b>${rb.targetG}g</b> (${rb.pct}%)</span>
        <span class="text-[#8B949E]">蛋白 ${rb.proteinG}g · 脂肪 ${rb.fatG}g</span>
      </div>
      <div class="w-full h-1.5 rounded bg-[#1E252F] overflow-hidden"><div class="h-full ${barCol}" style="width:${barW}%"></div></div>
    `;
    rbfList.innerHTML = RACE_BREAKFAST_ITEMS.map(it => {
      const q = Math.max(0, Math.round(+(STATE.fuelingConfig.raceBreakfast[it.id] || 0)));
      return `<div class="flex items-center justify-between gap-1.5 bg-[#151A21] border border-[#262E3A] rounded px-2 py-1 text-[11px]">
        <div class="min-w-0 truncate"><span class="text-[#F3F4F6]">${esc(it.name)}</span><span class="text-[#8B949E] font-mono ml-1">${it.carb}g</span></div>
        <div class="flex items-center gap-1 shrink-0">
          <button type="button" data-rbf-dec="${it.id}" class="w-6 h-6 rounded bg-[#0B0E11] border border-[#262E3A] text-[#F3F4F6] font-mono">-</button>
          <span class="w-5 text-center font-mono ${q > 0 ? 'text-[#2ECC71] font-bold' : 'text-[#8B949E]'}">${q}</span>
          <button type="button" data-rbf-inc="${it.id}" class="w-6 h-6 rounded bg-[#0B0E11] border border-[#262E3A] text-[#F3F4F6] font-mono">+</button>
        </div>
      </div>`;
    }).join('');
    rbfList.querySelectorAll('[data-rbf-dec]').forEach(b => b.addEventListener('click', () => {
      const id = b.dataset.rbfDec;
      STATE.fuelingConfig.raceBreakfast[id] = Math.max(0, (STATE.fuelingConfig.raceBreakfast[id] || 0) - 1);
      saveState(); renderFuelingTab();
    }));
    rbfList.querySelectorAll('[data-rbf-inc]').forEach(b => b.addEventListener('click', () => {
      const id = b.dataset.rbfInc;
      STATE.fuelingConfig.raceBreakfast[id] = Math.min(6, (STATE.fuelingConfig.raceBreakfast[id] || 0) + 1);
      saveState(); renderFuelingTab();
    }));
  }

  const kpiEl = document.getElementById('fuel-kpi-grid');
  if (kpiEl) {
    const durH = Math.floor(plan.durationMin / 60), durM = plan.durationMin % 60;
    const concCol = plan.bottleConcPct > 8 ? 'text-[#E74C3C]' : (plan.bottleConcPct > 6 ? 'text-[#F39C12]' : 'text-[#2ECC71]');
    const carbCol = plan.carbStatusLevel === 'err' ? 'text-[#E74C3C]' : (plan.carbStatusLevel === 'warn' ? 'text-[#F39C12]' : 'text-[#00A8E8]');
    const naCol = plan.naOverLevel === 'err' ? 'text-[#E74C3C]' : (plan.naOverLevel === 'warn' ? 'text-[#F39C12]' : 'text-[#F3F4F6]');
    kpiEl.innerHTML = `
      <div class="card p-3 min-w-0"><div class="gc-label">预计时长 / 机械做功</div><div class="text-lg font-bold font-mono text-[#F3F4F6] mt-0.5">${durH}h ${String(durM).padStart(2,'0')}m</div><div class="text-[11px] font-mono text-[#8B949E]">机械做功约 ${plan.estKj} kJ（非总代谢能耗）· ${plan.zone}</div></div>
      <div class="card p-3 min-w-0"><div class="gc-label">碳水目标</div><div class="text-lg font-bold font-mono ${carbCol} mt-0.5">${plan.carbPerHr}<span class="gc-unit">g/h</span></div><div class="text-[11px] font-mono ${plan.carbStatusLevel !== 'ok' ? carbCol : 'text-[#8B949E]'}">总目标 ${plan.totalCarbTarget}g · 已配 ${plan.totalCarbPlanned}g</div></div>
      <div class="card p-3 min-w-0"><div class="gc-label">补水与水壶</div><div class="text-lg font-bold font-mono text-[#2ECC71] mt-0.5">${(plan.totalFluidMl/1000).toFixed(2)}<span class="gc-unit">L</span></div><div class="text-[11px] font-mono text-[#8B949E]">${plan.fluidPerHr}ml/h · 共 ${plan.bottlesTotal} 壶 (${plan.bottleMl}ml)</div></div>
      <div class="card p-3 min-w-0"><div class="gc-label">汗钠需求</div><div class="text-lg font-bold font-mono ${naCol} mt-0.5">${plan.totalSodiumTarget}<span class="gc-unit">mg</span></div><div class="text-[11px] font-mono ${plan.naOverLevel !== 'ok' ? naCol : 'text-[#8B949E]'}">${plan.sodiumPerHr}mg/h · 已配 ${plan.totalSodiumPlanned}mg</div></div>
      <div class="card p-3 min-w-0"><div class="gc-label">水壶渗透压浓度</div><div class="text-lg font-bold font-mono ${concCol} mt-0.5">${plan.bottleConcPct}%</div><div class="text-[11px] font-mono text-[#8B949E]">单壶上限 ≤${plan.maxCarbPerBottle}g · 理想 4–6%</div></div>
      <div class="card p-3 min-w-0"><div class="gc-label">咖啡因总量</div><div class="text-lg font-bold font-mono text-[#F3F4F6] mt-0.5">${plan.caffTotalMg}<span class="gc-unit">mg</span></div><div class="text-[11px] font-mono text-[#8B949E]">体重上限 ≤ ${plan.maxSafeCaffMg}mg</div></div>
    `;
  }

  const warnEl = document.getElementById('fuel-warnings-box');
  if (warnEl) {
    if (!plan.warnings.length) {
      warnEl.classList.add('hidden');
      warnEl.innerHTML = '';
    } else {
      warnEl.classList.remove('hidden');
      warnEl.innerHTML = plan.warnings.map(w => {
        const cls = w.level === 'err'
          ? 'bg-[#E74C3C]/10 border-[#E74C3C]/50 text-[#F3F4F6]'
          : (w.level === 'warn' ? 'bg-[#F39C12]/10 border-[#F39C12]/50 text-[#F3F4F6]' : 'bg-[#007CC3]/10 border-[#007CC3]/40 text-[#F3F4F6]');
        const badge = w.level === 'err' ? '营养警戒' : (w.level === 'warn' ? '注意' : '营养提示');
        const fixBtn = (w.code === 'CARRY_LIMIT_EXCEEDED' && w.minRefillStops > 0)
          ? ` <button type="button" data-auto-refill="${w.minRefillStops}" class="ml-1.5 px-2 py-0.5 rounded bg-[#007CC3] hover:bg-[#0095E8] text-white text-[11px] font-semibold">自动设为 ${w.minRefillStops} 次补水</button>`
          : '';
        return `<div class="rounded border px-3 py-2 text-xs leading-relaxed ${cls}"><span class="font-bold mr-1.5">[${badge}]</span>${esc(w.text)}${fixBtn}</div>`;
      }).join('');
      warnEl.querySelectorAll('[data-auto-refill]').forEach(btn => {
        btn.addEventListener('click', () => {
          STATE.fuelingConfig.refillStops = Math.min(8, Math.max(0, +btn.dataset.autoRefill || 0));
          saveState(); renderFuelingTab();
          toast(`已将途中补水点设为 ${STATE.fuelingConfig.refillStops} 次`, 'ok');
        });
      });
    }
  }

  const pkSub = document.getElementById('fuel-packing-sub');
  const pkGrid = document.getElementById('fuel-packing-grid');
  const tlEl = document.getElementById('fuel-timeline-list');
  const tlBadge = document.getElementById('fuel-timeline-badge');
  const activeAiPlan = STATE.activeAiFuelingPlan && Array.isArray(STATE.activeAiFuelingPlan.items) ? STATE.activeAiFuelingPlan : null;
  if (activeAiPlan) {
    const aiSm = activeAiPlan.summary || {};
    if (pkSub) pkSub.textContent = `AI 定制直出方案（${aiSm.carbPerHr || 0} g/h 碳水 · ${aiSm.totalSodiumMg || 0}mg 钠 · ${aiSm.totalCaffMg || 0}mg 咖啡因）`;
    if (pkGrid) {
      const grouped = new Map();
      for (const it of activeAiPlan.items) {
        if (!it || !it.qty) continue;
        const prev = grouped.get(it.skuId);
        if (prev) prev.qty += it.qty;
        else grouped.set(it.skuId, { ...it });
      }
      pkGrid.innerHTML = Array.from(grouped.values()).map(it => {
        const catLbl = PANTRY_CAT_LABELS[it.category] || it.category || '补给';
        return `<div class="bg-[#0B0E11] border border-[#2ECC71]/40 rounded p-2.5 min-w-0">
          <div class="text-[11px] text-[#2ECC71]">AI · ${esc(catLbl)}</div>
          <div class="text-base font-bold font-mono text-[#F3F4F6] mt-0.5">${it.qty} 份</div>
          <div class="text-[11px] text-[#8B949E] truncate">${esc(it.name || it.skuId)}</div>
        </div>`;
      }).join('') || '<div class="text-xs text-[#8B949E] col-span-full">AI 方案无有效条目</div>';
    }
    const sortedAi = [...activeAiPlan.items].filter(it => it && it.qty > 0).sort((a, b) => a.slotMin - b.slotMin);
    if (tlBadge) tlBadge.textContent = `${sortedAi.length} 个 AI 节点 · 直出时间轴`;
    if (tlEl) {
      let cCarb = 0, cNa = 0;
      tlEl.innerHTML = sortedAi.map(it => {
        const itemC = (Number(it.carb) || 0) * (Number(it.qty) || 0);
        const itemNa = (Number(it.sodium) || 0) * (Number(it.qty) || 0);
        cCarb += itemC; cNa += itemNa;
        const hh = Math.floor(it.slotMin / 60), mm = it.slotMin % 60;
        const tStr = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
        const catLbl = PANTRY_CAT_LABELS[it.category] || it.category || '补给';
        return `<div class="flex flex-wrap items-start gap-2.5 bg-[#0B0E11] border border-[#2ECC71]/30 rounded px-2.5 py-2 text-xs">
          <div class="w-16 shrink-0 font-mono"><div class="font-bold text-[#2ECC71]">${tStr}</div><div class="text-[10px] text-[#8B949E]">${it.slotMin}m</div></div>
          <span class="pill bg-[#151A21] border text-[#2ECC71] border-[#2ECC71]/40 shrink-0">AI·${esc(catLbl)}</span>
          <div class="flex-1 min-w-0">
            <div class="font-semibold text-[#F3F4F6]">${esc(it.name || it.skuId)} ×${it.qty}</div>
            <div class="text-[11px] text-[#8B949E] mt-0.5">含 ${itemC}g 碳水 · ${itemNa}mg 钠${it.caff > 0 ? ` · ${it.caff * it.qty}mg 咖啡因` : ''}${it.dual ? ' · 1:0.8 双源' : ''}</div>
          </div>
          <div class="text-right font-mono text-[10px] text-[#8B949E] shrink-0"><div>累计 ${cCarb}g</div><div>${cNa}mg钠</div></div>
        </div>`;
      }).join('');
    }
  } else {
  if (pkSub) {
    if (plan.carryExceeded) {
      pkSub.innerHTML = `随车上限 ${plan.carryLimitPerLeg} 壶（需补水 ≥${plan.minRefillStops} 次，共 ${plan.bottlesTotal} 份） <button type="button" id="btn-pk-auto-refill" class="ml-1 px-2 py-0.5 rounded bg-[#007CC3] text-white text-[11px] font-semibold">自动设为 ${plan.minRefillStops} 次补水</button>`;
      const pkBtn = document.getElementById('btn-pk-auto-refill');
      if (pkBtn) pkBtn.addEventListener('click', () => {
        STATE.fuelingConfig.refillStops = Math.min(8, plan.minRefillStops);
        saveState(); renderFuelingTab();
      });
    } else if (plan.refillStops > 0) {
      pkSub.textContent = `含 ${plan.refillStops} 次补水点：单段随车携带 ${plan.packing.drink.bottlesPerLeg} 壶，另备 ${Math.max(0, plan.packing.drink.bottlesTotal - plan.packing.drink.bottlesPerLeg)} 份分装粉包`;
    } else {
      pkSub.textContent = `全程自备共 ${plan.packing.drink.bottlesTotal} 壶（每壶 ${plan.bottleMl}ml）`;
    }
  }
  if (pkGrid) {
    const p = plan.packing;
    const gelCountHtml = p.mainGel.count === 0.5
      ? '0.5 支<span class="text-[11px] text-[#F39C12] font-normal ml-1">半支/改普通胶</span>'
      : `${p.mainGel.count} 支${p.mainGel.spare ? ` <span class="text-xs text-[#2ECC71]">+${p.mainGel.spare}备</span>` : ''}`;
    const drinkTitle = p.drink.carryExceeded
      ? `随车 ${p.drink.carryLimitPerLeg} 壶`
      : `${p.drink.bottlesPerLeg} 壶随车`;
    const drinkSub = p.drink.carryExceeded
      ? `需补水 ≥${p.drink.minRefillStops} 次 · 共 ${p.drink.bottlesTotal} 份`
      : (p.drink.rawCarb > 0 && p.drink.waterBottles > 0
        ? `含碳水 ${p.drink.carbBottles} 壶 + 清水 ${p.drink.waterBottles} 壶`
        : `共 ${p.drink.bottlesTotal} 份 · ${esc(p.drink.label)}`);
    pkGrid.innerHTML = `
      <div class="bg-[#0B0E11] border border-[#262E3A] rounded p-2.5 min-w-0"><div class="text-[11px] text-[#8B949E]">主力能量胶</div><div class="text-base font-bold font-mono text-[#00A8E8] mt-0.5">${gelCountHtml}</div><div class="text-[11px] text-[#8B949E] truncate">${esc(p.mainGel.label)}</div></div>
      <div class="bg-[#0B0E11] border border-[#262E3A] rounded p-2.5 min-w-0"><div class="text-[11px] text-[#8B949E]">咖啡因胶</div><div class="text-base font-bold font-mono text-[#F39C12] mt-0.5">${p.caffGel.count} 支</div><div class="text-[11px] text-[#8B949E] truncate">${p.caffGel.count ? `${p.caffGel.caff}mg/支 · 后程提神` : '本场未启用'}</div></div>
      <div class="bg-[#0B0E11] border border-[#262E3A] rounded p-2.5 min-w-0"><div class="text-[11px] text-[#8B949E]">水壶 / 冲剂</div><div class="text-base font-bold font-mono ${p.drink.carryExceeded ? 'text-[#E74C3C]' : 'text-[#2ECC71]'} mt-0.5">${drinkTitle}</div><div class="text-[11px] text-[#8B949E] truncate">${drinkSub}</div></div>
      <div class="bg-[#0B0E11] border border-[#262E3A] rounded p-2.5 min-w-0"><div class="text-[11px] text-[#8B949E]">固态补给</div><div class="text-base font-bold font-mono text-[#F3F4F6] mt-0.5">${p.solid.count} 份</div><div class="text-[11px] text-[#8B949E] truncate">${p.solid.count ? esc(p.solid.label) : '无需/高强度归零'}</div></div>
      <div class="bg-[#0B0E11] border border-[#262E3A] rounded p-2.5 min-w-0"><div class="text-[11px] text-[#8B949E]">盐丸补钠</div><div class="text-base font-bold font-mono text-[#F3F4F6] mt-0.5">${p.saltCap.count} 粒</div><div class="text-[11px] text-[#8B949E] truncate">${p.saltCap.count ? `${p.saltCap.sodium}mg钠/粒 (上限${p.saltCap.maxSaltCaps})` : '水壶+胶钠量已足'}</div></div>
      <div class="bg-[#0B0E11] border border-[#262E3A] rounded p-2.5 min-w-0"><div class="text-[11px] text-[#8B949E]">补水节律</div><div class="text-base font-bold font-mono text-[#00A8E8] mt-0.5">每 15–20m</div><div class="text-[11px] text-[#8B949E] truncate">每次 2–3 大口 (~${Math.round(plan.fluidPerHr / 3.5)}ml)</div></div>
    `;
  }

  if (tlBadge) tlBadge.textContent = `${plan.timeline.length} 个节点 · 含水壶总累计`;
  if (tlEl) {
    tlEl.innerHTML = plan.timeline.map(it => {
      const tagCol = it.tag === '咖啡因' ? 'text-[#F39C12] border-[#F39C12]/40'
        : (it.tag === '早餐站' || it.tag === '早餐' ? 'text-[#2ECC71] border-[#2ECC71]/40'
        : (it.tag === '补水点' || it.tag === '水壶饮用' ? 'text-[#00A8E8] border-[#00A8E8]/40' : 'text-[#F3F4F6] border-[#262E3A]'));
      return `<div class="flex flex-wrap items-start gap-2.5 bg-[#0B0E11] border border-[#262E3A] rounded px-2.5 py-2 text-xs">
        <div class="w-16 shrink-0 font-mono">
          <div class="font-bold text-[#00A8E8]">${esc(it.timeStr)}</div>
          ${it.km ? `<div class="text-[10px] text-[#8B949E]">${esc(it.km)}</div>` : ''}
        </div>
        <span class="pill bg-[#151A21] border ${tagCol} shrink-0">${esc(it.tag)}</span>
        <div class="flex-1 min-w-0">
          <div class="font-semibold text-[#F3F4F6]">${esc(it.title)}</div>
          <div class="text-[11px] text-[#8B949E] mt-0.5">${esc(it.detail)}</div>
        </div>
        ${!it.isPre ? `<div class="text-right font-mono text-[10px] text-[#8B949E] shrink-0"><div>累计 ${it.cumCarb}g</div><div>${it.cumSodium}mg钠</div></div>` : ''}
      </div>`;
    }).join('');
  }
  }

  const recEl = document.getElementById('fuel-recovery-card');
  if (recEl) {
    const r = plan.recovery;
    const fluidPillTxt = r.estNetDeficitMl <= 150 ? '按口渴/正餐补水' : `参考补液 ${r.fluidMl}ml`;
    recEl.innerHTML = `
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h3 class="text-sm font-bold text-[#2ECC71]">骑后 30 分钟恢复补给建议</h3>
        <span class="pill whitespace-normal bg-[#0B0E11] text-[#2ECC71] border border-[#262E3A] font-mono">${esc(r.level)} · 碳水 ${r.carbG}g / 蛋白 ${r.proteinG}g / ${fluidPillTxt}</span>
      </div>
      <p class="text-xs text-[#F3F4F6] leading-relaxed">${esc(r.note)}</p>
    `;
  }
}

function bindFuelingEvents() {
  const onChange = (id, fn, evt = 'change') => {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener(evt, () => { fn(el); saveState(); renderFuelingTab(); });
  };
  document.querySelectorAll('#fuel-mode-group [data-fuel-mode]').forEach(btn => {
    btn.addEventListener('click', () => {
      STATE.fuelingConfig.mode = btn.dataset.fuelMode;
      saveState(); renderFuelingTab();
    });
  });
  onChange('fuel-in-dur', el => { STATE.fuelingConfig.indoorDurMin = +el.value || 60; }, 'input');
  onChange('fuel-in-zone', el => { STATE.fuelingConfig.indoorZone = el.value; });
  onChange('fuel-in-heat', el => { STATE.fuelingConfig.indoorHeat = el.value; });
  onChange('fuel-in-mealgap', el => { STATE.fuelingConfig.mealGap = el.value; });
  onChange('fuel-in-hour', el => { STATE.fuelingConfig.indoorStartHour = +el.value || 0; }, 'input');
  onChange('fuel-in-caff', el => { STATE.fuelingConfig.indoorCaffEnabled = el.checked; });

  onChange('fuel-out-dist', el => { STATE.fuelingConfig.distanceKm = Math.max(0, +el.value || 0); STATE.fuelingConfig.durationOverrideMin = 0; }, 'input');
  onChange('fuel-out-elev', el => { STATE.fuelingConfig.elevationM = Math.max(0, +el.value || 0); STATE.fuelingConfig.durationOverrideMin = 0; }, 'input');
  onChange('fuel-out-speed', el => { STATE.fuelingConfig.avgSpeedKmh = +el.value || 25; STATE.fuelingConfig.durationOverrideMin = 0; }, 'input');
  onChange('fuel-out-zone', el => { STATE.fuelingConfig.zone = el.value; });
  onChange('fuel-out-temp', el => { STATE.fuelingConfig.temp = el.value; });
  onChange('fuel-out-sweat', el => { STATE.fuelingConfig.sweatRate = el.value; });
  onChange('fuel-bottle-ml', el => { STATE.fuelingConfig.bottleMl = +el.value || 600; });
  onChange('fuel-carry-limit', el => { STATE.fuelingConfig.carryLimitPerLeg = +el.value || 2; });
  onChange('fuel-refill-stops', el => { STATE.fuelingConfig.refillStops = +el.value || 0; });
  onChange('fuel-dur-override', el => { STATE.fuelingConfig.durationOverrideMin = +el.value || 0; }, 'input');
  onChange('fuel-salty-sweat', el => { STATE.fuelingConfig.saltySweat = el.checked; });
  onChange('fuel-spare-gel', el => { STATE.fuelingConfig.carrySpareGel = el.checked; });

  onChange('fuel-mid-bf-en', el => { STATE.fuelingConfig.midBreakfast = el.checked; });
  onChange('fuel-mid-bf-min', el => { STATE.fuelingConfig.midBreakfastMin = +el.value || 90; }, 'input');
  onChange('fuel-mid-bf-type', el => { STATE.fuelingConfig.midBreakfastType = el.value; });
  onChange('fuel-mid-bf-carb', el => { STATE.fuelingConfig.midBreakfastCarb = +el.value || 70; });
  onChange('fuel-race-pre-hrs', el => { STATE.fuelingConfig.racePreHours = +el.value || 2; });

  onChange('fuel-gel-main-preset', el => {
    const p = FUEL_PRESETS.gelMain[el.value];
    if (p) STATE.fuelingConfig.gelMain = { preset: el.value, carb: p.carb, sodium: p.sodium, dual: p.dual };
  });
  onChange('fuel-gel-main-carb', el => { STATE.fuelingConfig.gelMain.carb = +el.value || 22; }, 'input');
  onChange('fuel-gel-main-na', el => { STATE.fuelingConfig.gelMain.sodium = +el.value || 0; }, 'input');
  onChange('fuel-gel-main-dual', el => { STATE.fuelingConfig.gelMain.dual = el.checked; });

  onChange('fuel-gel-caff-en', el => { STATE.fuelingConfig.gelCaff.enabled = el.checked; });
  onChange('fuel-gel-caff-preset', el => {
    const p = FUEL_PRESETS.gelCaff[el.value];
    if (p) STATE.fuelingConfig.gelCaff = { ...STATE.fuelingConfig.gelCaff, preset: el.value, carb: p.carb, sodium: p.sodium, caff: p.caff, dual: p.dual };
  });
  onChange('fuel-gel-caff-carb', el => { STATE.fuelingConfig.gelCaff.carb = +el.value || 25; }, 'input');
  onChange('fuel-gel-caff-na', el => { STATE.fuelingConfig.gelCaff.sodium = +el.value || 0; }, 'input');
  onChange('fuel-gel-caff-mg', el => { STATE.fuelingConfig.gelCaff.caff = +el.value || 75; }, 'input');

  onChange('fuel-drink-preset', el => {
    const p = FUEL_PRESETS.drink[el.value];
    if (p) STATE.fuelingConfig.drink = { preset: el.value, carb: p.carb, sodium: p.sodium, dual: !!p.dual };
  });
  onChange('fuel-drink-carb', el => { STATE.fuelingConfig.drink.carb = +el.value || 0; }, 'input');
  onChange('fuel-drink-na', el => { STATE.fuelingConfig.drink.sodium = +el.value || 0; }, 'input');
  onChange('fuel-drink-dual', el => { STATE.fuelingConfig.drink.dual = el.checked; });

  onChange('fuel-salt-en', el => { STATE.fuelingConfig.saltCap.enabled = el.checked; });
  onChange('fuel-salt-preset', el => {
    const p = FUEL_PRESETS.saltCap[el.value];
    if (p) STATE.fuelingConfig.saltCap = { ...STATE.fuelingConfig.saltCap, preset: el.value, sodium: p.sodium };
  });
  onChange('fuel-salt-na', el => { STATE.fuelingConfig.saltCap.sodium = +el.value || 250; }, 'input');

  onChange('fuel-solid-en', el => { STATE.fuelingConfig.solid.enabled = el.checked; });
  onChange('fuel-solid-preset', el => {
    const p = FUEL_PRESETS.solid[el.value];
    if (p) STATE.fuelingConfig.solid = { ...STATE.fuelingConfig.solid, preset: el.value, carb: p.carb, sodium: p.sodium };
  });
  onChange('fuel-solid-carb', el => { STATE.fuelingConfig.solid.carb = +el.value || 30; }, 'input');
  onChange('fuel-solid-na', el => { STATE.fuelingConfig.solid.sodium = +el.value || 0; }, 'input');

  const btnCopySticker = document.getElementById('btn-copy-fuel-sticker');
  if (btnCopySticker) {
    const copyStickerFallback = t => {
      const ta = document.createElement('textarea');
      ta.value = t;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        const ok = document.execCommand('copy');
        toast(ok ? '已复制「上管补给贴纸」到剪贴板！' : '复制失败，请手动复制', ok ? 'ok' : 'err');
      } catch (e) {
        toast('当前环境不支持自动剪贴板，请直接查看时间轴', 'info');
      }
      ta.remove();
    };
    btnCopySticker.addEventListener('click', () => {
      if (!_lastFuelingPlan) renderFuelingTab();
      const txt = _lastFuelingPlan ? _lastFuelingPlan.stickerText : '';
      if (!txt) return;
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(txt).then(() => toast('已复制「上管补给贴纸」到剪贴板！', 'ok')).catch(() => copyStickerFallback(txt));
      } else {
        copyStickerFallback(txt);
      }
    });
  }

  const btnGotoFuel = document.getElementById('btn-goto-fueling');
  if (btnGotoFuel) {
    btnGotoFuel.addEventListener('click', () => {
      const wk = getActiveWeek();
      const d = wk && wk.days ? wk.days[STATE.selectedDayIdx] : null;
      const w = d && d.workoutId ? CATALOG_BY_ID[d.workoutId] : null;
      if (w) {
        const m = calcMetricsFromSegments(getEffectiveSegments(w, STATE.planConfig.filters, d.mod));
        const isOut = d.role === 'LONG' || w.p === 'OUTDOOR_55KM';
        const z = inferZoneFromIf(m.ifVal);
        STATE.fuelingConfig = mergeFuelingConfig(STATE.fuelingConfig);
        if (isOut) {
          STATE.fuelingConfig.mode = 'outdoor';
          STATE.fuelingConfig.durationOverrideMin = m.durationMin;
          STATE.fuelingConfig.zone = z;
          const kmMatch = String(`${w.id || ''} ${w.n || ''}`).match(/(\d+)\s*km/i);
          STATE.fuelingConfig.distanceKm = kmMatch ? +kmMatch[1] : 0;
        } else {
          STATE.fuelingConfig.mode = 'indoor';
          STATE.fuelingConfig.indoorDurMin = m.durationMin;
          STATE.fuelingConfig.indoorZone = z;
        }
        saveState();
        toast(`已带入当日课程「${w.n}」（${m.durationMin}m · ${z}）至补给计算器`, 'ok');
      }
      switchTab('fueling');
    });
  }

  // P1-E: Add SKU into independent pantry
  const btnPantryAdd = document.getElementById('btn-pantry-add');
  if (btnPantryAdd) {
    btnPantryAdd.addEventListener('click', () => {
      const nameEl = document.getElementById('pantry-new-name');
      const catEl = document.getElementById('pantry-new-cat');
      const carbEl = document.getElementById('pantry-new-carb');
      const naEl = document.getElementById('pantry-new-na');
      const caffEl = document.getElementById('pantry-new-caff');
      const stockEl = document.getElementById('pantry-new-stock');
      const priceEl = document.getElementById('pantry-new-price');
      const dualEl = document.getElementById('pantry-new-dual');
      const name = String(nameEl ? nameEl.value : '').trim().slice(0, 32);
      if (!name) { toast('请输入补给品名称', 'warn'); return; }
      const newSku = {
        id: `sku_${Date.now().toString(36)}_${Math.floor(Math.random() * 1000)}`,
        name,
        category: catEl ? catEl.value : 'gel',
        carb: carbEl ? Math.max(0, Math.min(120, Math.round(+carbEl.value || 0))) : 0,
        sodium: naEl ? Math.max(0, Math.min(2000, Math.round(+naEl.value || 0))) : 0,
        caff: caffEl ? Math.max(0, Math.min(300, Math.round(+caffEl.value || 0))) : 0,
        dual: !!(dualEl && dualEl.checked),
        stock: stockEl ? Math.max(0, Math.min(999, Math.round(+stockEl.value || 0))) : 0,
        price: priceEl ? Math.max(0, Math.min(999, Math.round((+priceEl.value || 0) * 10) / 10)) : 0
      };
      STATE.fuelingPantry = [...getFuelingPantry(), newSku];
      if (nameEl) nameEl.value = '';
      saveState();
      renderFuelingTab();
      toast(`已添加「${newSku.name}」到补给库`, 'ok');
    });
  }

  // P1-D / v0.1.9.8 NU-B: Deterministic Undo & Switch-back for AI Fueling Plan
  const revertToLocalMatrix = (msg = '已切回本地确定性补给矩阵') => {
    STATE.activeAiFuelingPlan = null;
    if (_prevFuelingConfig) {
      STATE.fuelingConfig = mergeFuelingConfig(_prevFuelingConfig);
      _prevFuelingConfig = null;
    }
    saveState();
    renderFuelingTab();
    toast(msg, 'info');
  };
  const btnFuelUndo = document.getElementById('btn-fuel-ai-undo');
  if (btnFuelUndo) {
    btnFuelUndo.addEventListener('click', () => {
      if (!_prevFuelingConfig && !STATE.activeAiFuelingPlan) return;
      revertToLocalMatrix('已撤销 AI 补给方案，恢复原始配置');
    });
  }
  const btnFuelSwitchBack = document.getElementById('btn-fuel-ai-switch-back');
  if (btnFuelSwitchBack) {
    btnFuelSwitchBack.addEventListener('click', () => revertToLocalMatrix('已切回本地矩阵方案'));
  }

  // v0.1.9.6 / v0.1.9.7: Simple AI One-Click Fueling Planner with Deterministic Validation
  const btnFuelAi = document.getElementById('btn-fuel-ai-plan');
  if (btnFuelAi) {
    btnFuelAi.addEventListener('click', async () => {
      const box = document.getElementById('fuel-ai-result');
      if (typeof isLlmEnabled !== 'function' || !isLlmEnabled()) {
        toast('请先在「系统设置」启用 LLM 引擎', 'warn'); return;
      }
      const cfg = mergeFuelingConfig(STATE.fuelingConfig);
      const plan = calcFuelingPlan(cfg, STATE.settings.weight, STATE.settings.ftp);
      const pantry = getFuelingPantry();
      btnFuelAi.disabled = true;
      btnFuelAi.textContent = 'AI 生成中...';
      if (box) { box.classList.remove('hidden'); box.innerHTML = '<span class="text-[#8B949E]">正在结合补给库与本地确定性矩阵生成并校验方案...</span>'; }
      try {
        // Whitelisted fields only (no raw arbitrary strings injected into system context)
        const safePantry = pantry.map(s => ({
          skuId: String(s.id).replace(/[^a-zA-Z0-9_-]/g, ''),
          category: s.category,
          carb: +s.carb || 0,
          sodium: +s.sodium || 0,
          caff: +s.caff || 0,
          dual: !!s.dual,
          stock: +s.stock || 0,
          price: +s.price || 0
        }));
        const detCtx = {
          mode: plan.mode,
          durationMin: plan.durationMin,
          zone: plan.zone,
          carbPerHr: plan.carbPerHr,
          fluidPerHr: plan.fluidPerHr,
          sodiumPerHr: plan.sodiumPerHr,
          maxSafeCaffMg: plan.maxSafeCaffMg,
          sglt1PerHr: plan.sglt1PerHr,
          exoDualRatio: plan.exoDualRatio,
          carbCapPerHr: plan.carbCapPerHr,
          solidAllowed: plan.zone !== 'Z5+',
          timelineCount: plan.timeline.length,
          packing: plan.packing,
          warnings: plan.warnings.map(w => ({ code: w.code, level: w.level })),
          pantry: safePantry
        };
        const prompt = `你是运动营养助理。请严格从以下补给库 skuId 中选择，输出一个简短 JSON 代码块，格式：
\`\`\`json
{"items":[{"skuId":"...","qty":1,"slotMin":45}],"note":"简洁执行说明"}
\`\`\`
规则：1) 训练参考外源碳水上限：单源 60 g/h，双源按 60+30*exoDualRatio 计算（当前参考上限约 ${plan.carbCapPerHr} g/h，为训练实操参考而非绝对生理墙）；2) 咖啡因总量不超过 ${plan.maxSafeCaffMg} mg；3) Z5+ 不安排固态补给（solidAllowed=${detCtx.solidAllowed}）；4) 任意两次胶/咖啡因胶间隔 >= 15 分钟；5) 数量不超过对应 SKU 库存（stock>0 时）。
确定性上下文：${JSON.stringify(detCtx)}`;
        const reply = await callLlmCoach(prompt, { contextPacket: detCtx });
        const jsonMatch = String(reply || '').match(/```(?:json)?\s*([\s\S]*?)```/i) || String(reply || '').match(/(\{[\s\S]*\})/);
        let parsed = null;
        if (jsonMatch) {
          try { parsed = JSON.parse(jsonMatch[1]); } catch (_) { parsed = null; }
        }
        const check = validateAiFuelingProposal(parsed, plan, pantry);
        if (!check.ok) {
          _lastValidAiProposal = null;
          const pills = check.violations.map(v => `<span class="inline-block px-1.5 py-0.5 mr-1 mb-1 rounded bg-[#E74C3C]/20 border border-[#E74C3C]/40 text-[#E74C3C] text-[10px] font-semibold" title="${esc(v.detail)}">${esc(v.label)}</span>`).join('');
          const details = check.violations.map(v => `<li class="text-[#8B949E]">${esc(v.label)}：${esc(v.detail)}</li>`).join('');
          if (box) {
            box.innerHTML = `<div class="space-y-2">
              <div class="text-xs font-semibold text-[#E74C3C]">AI 方案未通过本地确定性校验，已拒绝设为可执行方案（以下方本地矩阵方案为准）：</div>
              <div>${pills}</div>
              <ul class="list-disc pl-4 space-y-0.5 text-[11px]">${details}</ul>
              <div class="text-[10px] text-[#8B949E] pt-1 border-t border-[#262E3A]">AI 仅做参考建议，实际配比以本地确定性矩阵计算与校验结果为准。</div>
            </div>`;
          }
        } else {
          _lastValidAiProposal = check;
          const sm = check.summary;
          const itemsHtml = sm.items.map(it => `<div class="flex items-center justify-between text-[11px] bg-[#151A21] border border-[#262E3A] rounded px-2 py-1"><span>${esc(it.sku.name)} ×${it.qty}</span><span class="font-mono text-[#00A8E8]">${it.slotMin}m</span></div>`).join('');
          const noteTxt = parsed && parsed.note ? `<div class="text-[11px] text-[#8B949E]">${esc(String(parsed.note).slice(0, 200))}</div>` : '';
          if (box) {
            box.innerHTML = `<div class="space-y-2">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <span class="text-xs font-semibold text-[#2ECC71]">✓ 通过本地确定性校验（${sm.carbPerHr} g/h 碳水 · 双源 ${Math.round(sm.dualRatio * 100)}% · 上限 ${sm.carbCapPerHr} g/h · ${sm.totalCaffMg}mg 咖啡因）</span>
                <button type="button" id="btn-fuel-ai-apply" class="gc-tap px-2.5 py-1 rounded bg-[#2ECC71] hover:bg-[#27ae60] text-[#0B0E11] text-[11px] font-bold transition">应用方案</button>
              </div>
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-1.5">${itemsHtml}</div>
              ${noteTxt}
              <div class="text-[10px] text-[#8B949E] pt-1 border-t border-[#262E3A]">AI 仅做参考建议，实际配比以本地确定性矩阵计算与校验结果为准。</div>
            </div>`;
            const applyBtn = document.getElementById('btn-fuel-ai-apply');
            if (applyBtn) {
              applyBtn.addEventListener('click', () => {
                if (!_lastValidAiProposal || !_lastValidAiProposal.summary) return;
                if (!_prevFuelingConfig) {
                  _prevFuelingConfig = JSON.parse(JSON.stringify(mergeFuelingConfig(STATE.fuelingConfig)));
                }
                const smApply = _lastValidAiProposal.summary;
                STATE.activeAiFuelingPlan = {
                  items: smApply.items.map(it => ({
                    skuId: it.skuId,
                    name: it.sku.name,
                    category: it.sku.category,
                    carb: +it.sku.carb || 0,
                    sodium: +it.sku.sodium || 0,
                    caff: +it.sku.caff || 0,
                    dual: !!it.sku.dual,
                    qty: it.qty,
                    slotMin: it.slotMin
                  })),
                  note: parsed && parsed.note ? String(parsed.note).slice(0, 200) : '',
                  appliedAt: new Date().toISOString(),
                  summary: {
                    totalCarbG: smApply.totalCarbG,
                    carbPerHr: smApply.carbPerHr,
                    dualRatio: smApply.dualRatio,
                    carbCapPerHr: smApply.carbCapPerHr,
                    totalSodiumMg: smApply.totalSodiumMg,
                    sodiumPerHr: smApply.sodiumPerHr,
                    totalCaffMg: smApply.totalCaffMg
                  }
                };
                saveState();
                renderFuelingTab();
                toast('已应用 AI 定制补给方案（清单与时间轴已切换，可随时切回本地矩阵）', 'ok');
              });
            }
          }
        }
      } catch (err) {
        if (box) box.innerHTML = `<span class="text-[#E74C3C]">AI 补给规划失败：${esc(err.message)}</span>`;
      } finally {
        btnFuelAi.disabled = false;
        btnFuelAi.textContent = 'AI 一键生成补给方案';
      }
    });
  }
}

