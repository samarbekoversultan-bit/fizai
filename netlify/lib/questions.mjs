import { randomInt } from 'node:crypto';

// Each template returns [given quantities, unknown, unit, solution, value].
// All values are integral in the requested units. Options are shuffled server-side.
const bank = {
  7: [
    ['Равномерное движение|Uniform motion|Бірқалыпты қозғалыс', (a,b) => [`v = ${a} м/с, t = ${b} с`, 's', 'м', 's = vt', a*b]],
    ['Плотность вещества|Density|Заттың тығыздығы', (a,b) => [`m = ${a*b} г, V = ${b} см³`, 'ρ','г/см³','ρ = m / V', a]],
    ['Давление на опору|Pressure on a surface|Тірекке түсетін қысым', (a,b) => [`F = ${a*b*10} Н, S = ${a} м²`,'p','Па','p = F / S', b*10]],
    ['Сила тяжести|Gravitational force|Ауырлық күші', (a) => [`m = ${a} кг, g = 10 м/с²`,'F','Н','F = mg', a*10]],
    ['Работа силы вдоль пути|Work along the path|Жол бойындағы күш жұмысы', (a,b) => [`F = ${b} Н, s = ${a} м`,'A','Дж','A = Fs', a*b]],
    ['Мощность|Power|Қуат', (a,b) => [`A = ${a*b*5} Дж, t = ${b} с`,'P','Вт','P = A / t', a*5]]
  ],
  8: [
    ['Закон Ома|Ohm’s law|Ом заңы', (a,b) => [`U = ${a*b} В, R = ${a} Ом`,'I','А','I = U / R', b]],
    ['Мощность тока|Electric power|Ток қуаты', (a,b) => [`U = ${a} В, I = ${b} А`,'P','Вт','P = UI', a*b]],
    ['Электрический заряд|Electric charge|Электр заряды', (a,b) => [`I = ${a} А, t = ${b*10} с`,'q','Кл','q = It', a*b*10]],
    ['Нагревание воды|Heating water|Суды қыздыру', (a,b) => [`c = 4200 Дж/(кг·К), m = ${a} кг, ΔT = ${b} К`,'Q','Дж','Q = cmΔT', 4200*a*b]],
    ['Последовательное соединение|Series circuit|Тізбектей жалғау', (a,b) => [`R₁ = ${a} Ом, R₂ = ${b} Ом`,'R','Ом','R = R₁ + R₂', a+b]],
    ['Закон Джоуля — Ленца|Joule heating|Джоуль — Ленц заңы', (a,b) => [`I = 2 А, R = ${a} Ом, t = ${b} с`,'Q','Дж','Q = I²Rt', 4*a*b]]
  ],
  9: [
    ['Второй закон Ньютона|Newton’s second law|Ньютонның екінші заңы', (a,b) => [`m = ${a} кг, a = ${b} м/с²`,'F','Н','F = ma', a*b]],
    ['Импульс тела|Momentum|Дене импульсі', (a,b) => [`m = ${a} кг, v = ${b} м/с`,'p','кг·м/с','p = mv', a*b]],
    ['Кинетическая энергия|Kinetic energy|Кинетикалық энергия', (a,b) => [`m = ${2*a} кг, v = ${b} м/с`,'Eₖ','Дж','Eₖ = mv² / 2', a*b*b]],
    ['Равноускоренное движение|Constant acceleration|Теңүдемелі қозғалыс', (a,b) => [`v₀ = 3 м/с, a = ${a} м/с², t = ${b} с`,'v','м/с','v = v₀ + at', 3+a*b]],
    ['Частота колебаний|Frequency|Тербеліс жиілігі', (a,b) => [`N = ${a*b}, t = ${b} с`,'ν','Гц','ν = N / t', a]],
    ['Скорость волны|Wave speed|Толқын жылдамдығы', (a,b) => [`λ = ${a} м, ν = ${b} Гц`,'v','м/с','v = λν', a*b]]
  ],
  10: [
    ['Изобарное расширение газа|Isobaric expansion|Газдың изобаралық ұлғаюы', (a,b) => [`p = ${a} кПа, ΔV = ${b} м³`,'A','кДж','A = pΔV', a*b]],
    ['Изотермическое сжатие идеального газа|Isothermal compression of an ideal gas|Идеал газды изотермалық сығу', (a,b) => [`p₁ = ${a} кПа, V₁ = ${b*2} л, V₂ = 2 л`,'p₂','кПа','p₂ = p₁V₁ / V₂', a*b]],
    ['Заряд конденсатора|Capacitor charge|Конденсатор заряды', (a,b) => [`C = ${a} мкФ, U = ${b} В`,'q','мкКл','q = CU', a*b]],
    ['Однородное поле между пластинами|Uniform field between plates|Пластиналар арасындағы біртекті өріс', (a,b) => [`U = ${a*b} В, d = ${b} мм`,'E','В/м','E = U / d', a*1000]],
    ['Энергия конденсатора|Capacitor energy|Конденсатор энергиясы', (a,b) => [`C = ${a*2} мкФ, U = ${b} В`,'W','мкДж','W = CU² / 2', a*b*b]],
    ['Изохорное нагревание идеального газа|Constant-volume heating of an ideal gas|Идеал газды изохоралық қыздыру', (a,b) => [`p₁ = ${a} кПа, T₁ = 200 К, T₂ = ${b*200} К`,'p₂','кПа','p₂ = p₁T₂ / T₁', a*b]]
  ],
  11: [
    ['Энергия магнитного поля катушки|Energy in an inductor|Катушканың магнит өрісінің энергиясы', (a,b) => [`L = ${2*a} Гн, I = ${b} А`,'W','Дж','W = LI² / 2', a*b*b]],
    ['Идеальный трансформатор|Ideal transformer|Идеал трансформатор', (a,b) => [`U₁ = ${a} В, N₁ = 100, N₂ = ${b*100}`,'U₂','В','U₂ = U₁N₂ / N₁', a*b]],
    ['Оптическая сила собирающей линзы|Power of a converging lens|Жинағыш линзаның оптикалық күші', (a) => [`F = ${[10,20,25,50][a%4]} см`,'D','дптр','D = 1 / F', [10,5,4,2][a%4]]],
    ['Распад за два периода полураспада|Decay after two half-lives|Екі жартылай ыдырау кезеңінен кейін', (a,b) => [`N₀ = ${a*b*4}, t = 2T½`,'N','', 'N = N₀ / 2²', a*b]],
    ['Фотоэффект|Photoelectric effect|Фотоэффект', (a,b) => [`hν = ${a+b} эВ, A = ${b} эВ`,'Eₖ max','эВ','Eₖ max = hν − A', a]],
    ['Дифракционная решётка|Diffraction grating|Дифракциялық тор', (a,b) => [`d = ${a*b*200} нм, sin θ = 0.5, k = ${b}`,'λ','нм','λ = d sin θ / k', a*100]]
  ]
};

export function shuffle(values) {
  const items = [...values];
  for (let i = items.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}

export function makeRound(grade) {
  return shuffle(bank[grade]).slice(0, 5).map(([topic, generate]) => {
    const [given, find, unit, law, value] = generate(randomInt(2, 10), randomInt(2, 10));
    const offsets = shuffle([-0.5, -0.25, -0.1, 0.1, 0.25, 0.5, 1]);
    const variants = new Set([value]);
    for (const offset of offsets) {
      variants.add(Math.max(1, Math.round(value * (1 + offset))));
      if (variants.size === 4) break;
    }
    for (let d = 1; variants.size < 4; d++) variants.add(value + d);
    const options = shuffle(variants);
    return { topic: topic.split('|'), given, find, unit, options, answer: options.indexOf(value), law };
  });
}
