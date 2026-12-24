(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.GameMap = api;
  }
})(typeof self !== 'undefined' ? self : this, function () {
  const REGIONS = [
    { id: 'nordia', name: 'Nordia', bonus: 4, color: '#93c5fd' },
    { id: 'aurelia', name: 'Aurelia', bonus: 3, color: '#fcd34d' },
    { id: 'verdant', name: 'Verdant', bonus: 3, color: '#86efac' },
    { id: 'khet', name: 'Khet', bonus: 4, color: '#fdba74' },
    { id: 'sarab', name: 'Sarab', bonus: 5, color: '#c4b5fd' },
    { id: 'pelagos', name: 'Pelagos', bonus: 3, color: '#67e8f9' }
  ];

  const territories = [];
  function t(id, name, region, points, x, y) {
    territories.push({ id, name, region, points, label: { x, y } });
  }

  t('nor_1', 'Frostpeak', 'nordia', '70,80 180,55 220,130 150,170 80,145', 145, 110);
  t('nor_2', 'Ironwood', 'nordia', '180,55 300,75 285,150 220,130', 245, 105);
  t('nor_3', 'Glacier Gate', 'nordia', '300,75 390,115 350,190 285,150', 335, 135);
  t('nor_4', 'Wolf Den', 'nordia', '80,145 150,170 190,250 105,235 55,185', 125, 195);
  t('nor_5', 'Aurora Fields', 'nordia', '150,170 220,130 285,150 260,235 190,250', 220, 190);
  t('nor_6', 'Northwatch', 'nordia', '285,150 350,190 320,260 260,235', 305, 205);
  t('nor_7', 'Whitefall', 'nordia', '105,235 190,250 260,235 320,260 275,315 145,300 90,270', 200, 265);

  t('aur_1', 'Sunspire', 'aurelia', '65,350 170,325 220,390 160,445 75,425', 145, 385);
  t('aur_2', 'Golden Plain', 'aurelia', '170,325 285,345 300,420 220,390', 240, 375);
  t('aur_3', 'Amber Coast', 'aurelia', '285,345 390,385 350,455 300,420', 335, 410);
  t('aur_4', "Lion's Basin", 'aurelia', '75,425 160,445 185,525 95,510 50,465', 120, 465);
  t('aur_5', 'Silverwood', 'aurelia', '160,445 220,390 300,420 275,500 185,525', 230, 460);
  t('aur_6', 'Sunken Steps', 'aurelia', '300,420 350,455 325,525 275,500', 315, 475);
  t('aur_7', 'Ember Vale', 'aurelia', '95,510 185,525 275,500 325,525 280,575 150,570 80,540', 200, 535);

  t('ver_1', 'Mosslight', 'verdant', '85,600 180,580 225,640 165,690 75,670', 145, 635);
  t('ver_2', 'Riverbend', 'verdant', '180,580 295,600 310,665 225,640', 245, 625);
  t('ver_3', 'Thornwood', 'verdant', '295,600 395,645 355,710 310,665', 340, 655);
  t('ver_4', 'Greenhollow', 'verdant', '75,670 165,690 180,765 100,750 55,710', 120, 715);
  t('ver_5', 'Wildflower Plain', 'verdant', '165,690 225,640 310,665 285,735 180,765', 230, 705);
  t('ver_6', 'Canopy Run', 'verdant', '310,665 355,710 330,770 285,735', 320, 725);
  t('ver_7', 'Verdant Heart', 'verdant', '100,750 180,765 285,735 330,770 275,795 135,790 75,775', 200, 765);

  t('khe_1', 'Dune Crown', 'khet', '790,85 900,55 950,125 875,170 800,145', 865, 115);
  t('khe_2', 'Obsidian Step', 'khet', '900,55 1030,80 1010,155 950,125', 970, 110);
  t('khe_3', 'Sandstorm', 'khet', '1030,80 1130,125 1090,200 1010,155', 1070, 145);
  t('khe_4', 'Jackal Ridge', 'khet', '800,145 875,170 910,250 825,235 770,185', 855, 195);
  t('khe_5', 'Sunscour', 'khet', '875,170 950,125 1010,155 985,240 910,250', 945, 195);
  t('khe_6', 'Desert Gate', 'khet', '1010,155 1090,200 1050,265 985,240', 1045, 215);
  t('khe_7', 'Khet Sanctum', 'khet', '825,235 910,250 985,240 1050,265 1000,315 865,305 790,265', 925, 270);

  t('sar_1', 'Crossroads', 'sarab', '455,355 565,325 620,390 555,445 465,425', 545, 390);
  t('sar_2', 'Stonebridge', 'sarab', '565,325 685,350 700,425 620,390', 640, 380);
  t('sar_3', 'Cloudstep', 'sarab', '685,350 800,390 760,465 700,425', 735, 415);
  t('sar_4', "Merchant's Rest", 'sarab', '465,425 555,445 580,525 490,510 435,465', 520, 475);
  t('sar_5', 'Central Spire', 'sarab', '555,445 620,390 700,425 675,510 580,525', 625, 465);
  t('sar_6', 'Farmarker', 'sarab', '700,425 760,465 735,535 675,510', 720, 485);
  t('sar_7', 'Sarab Basin', 'sarab', '490,510 580,525 675,510 735,535 690,585 550,580 470,550', 610, 545);

  t('pel_1', 'Coral Cay', 'pelagos', '745,625 850,595 905,660 840,715 755,695', 835, 655);
  t('pel_2', 'Pearl Island', 'pelagos', '850,595 970,620 990,690 905,660', 930, 645);
  t('pel_3', 'Stormreach', 'pelagos', '970,620 1100,665 1060,740 990,690', 1040, 690);
  t('pel_4', 'Turtle Bay', 'pelagos', '755,695 840,715 865,785 780,770 725,735', 805, 745);
  t('pel_5', 'Sapphire Atoll', 'pelagos', '840,715 905,660 990,690 965,765 865,785', 915, 740);
  t('pel_6', 'Eastwind Isle', 'pelagos', '990,690 1060,740 1030,795 965,765', 1010, 755);
  t('pel_7', 'Pelagos Crown', 'pelagos', '780,770 865,785 965,765 1030,795 970,810 840,805 760,795', 900, 790);

  const links = [];
  const internalEdges = [[1, 2], [1, 4], [1, 5], [2, 3], [2, 5], [3, 6], [4, 5], [4, 7], [5, 6], [5, 7], [6, 7]];
  for (const prefix of ['nor', 'aur', 'ver', 'khe', 'sar', 'pel']) {
    for (const [a, b] of internalEdges) {
      links.push([`${prefix}_${a}`, `${prefix}_${b}`]);
    }
  }
  links.push(
    ['nor_7', 'aur_1'],
    ['nor_7', 'aur_2'],
    ['nor_6', 'sar_2'],
    ['aur_7', 'ver_1'],
    ['aur_7', 'ver_2'],
    ['aur_6', 'sar_4'],
    ['aur_7', 'sar_7'],
    ['khe_7', 'sar_3'],
    ['khe_6', 'sar_3'],
    ['sar_7', 'pel_1'],
    ['sar_6', 'pel_2'],
    ['ver_6', 'sar_7'],
    ['sar_7', 'pel_7']
  );

  const TERRITORY_BY_ID = Object.fromEntries(territories.map((territory) => [territory.id, territory]));
  const REGION_BY_ID = Object.fromEntries(REGIONS.map((region) => [region.id, region]));
  const ADJACENCY = Object.fromEntries(territories.map((territory) => [territory.id, new Set()]));
  for (const [a, b] of links) {
    if (!TERRITORY_BY_ID[a] || !TERRITORY_BY_ID[b] || a === b) {
      throw new Error(`Invalid map link: ${a} -> ${b}`);
    }
    ADJACENCY[a].add(b);
    ADJACENCY[b].add(a);
  }

  return {
    REGIONS,
    TERRITORIES: territories,
    TERRITORY_BY_ID,
    REGION_BY_ID,
    LINKS: links,
    ADJACENCY: Object.fromEntries(Object.entries(ADJACENCY).map(([id, neighbors]) => [id, [...neighbors]])),
    PLAYER_COLORS: ['#fb7185', '#60a5fa', '#34d399', '#fbbf24', '#c084fc', '#22d3ee']
  };
});
