/*
 * sboard random names (shared by the server and the pad).
 *
 *   instanceId(taken)   one English food word + 4 digits, e.g. "mango4821"; never one in `taken` (a Set / fn)
 *   canvasName()        a US or European place name + a time-of-day expression + 3 digits, e.g. "Lisbon Dusk 042"
 *   INSTANCE_RE         the shape of an instance id (the last part of an instance URL)
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SBNames = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const FOODS = ['apple', 'apricot', 'bagel', 'banana', 'basil', 'bean', 'berry', 'biscuit', 'bread', 'brownie', 'burrito',
    'butter', 'cabbage', 'cake', 'carrot', 'cashew', 'cheese', 'cherry', 'chili', 'cocoa', 'coconut', 'cookie', 'corn',
    'cracker', 'cream', 'crepe', 'cucumber', 'curry', 'date', 'donut', 'dumpling', 'fig', 'garlic', 'ginger', 'grape',
    'guava', 'honey', 'kale', 'kiwi', 'leek', 'lemon', 'lentil', 'lime', 'mango', 'maple', 'melon', 'mint', 'mochi',
    'muffin', 'noodle', 'nutmeg', 'oat', 'olive', 'onion', 'orange', 'papaya', 'pasta', 'peach', 'peanut', 'pear', 'pepper',
    'pickle', 'pie', 'plum', 'popcorn', 'potato', 'pretzel', 'pudding', 'pumpkin', 'radish', 'raisin', 'ramen', 'rice',
    'salad', 'salmon', 'sesame', 'soup', 'spinach', 'sushi', 'taco', 'tea', 'toast', 'tofu', 'tomato', 'truffle', 'tuna',
    'vanilla', 'waffle', 'walnut', 'yam', 'yogurt'];
  const PLACES = ['Boston', 'Denver', 'Seattle', 'Austin', 'Portland', 'Savannah', 'Tucson', 'Chicago', 'Phoenix', 'Memphis',
    'Brooklyn', 'Sedona', 'Monterey', 'Nashville', 'Santa Fe', 'Lisbon', 'Porto', 'Seville', 'Valencia', 'Bordeaux',
    'Lyon', 'Geneva', 'Zurich', 'Vienna', 'Prague', 'Krakow', 'Bergen', 'Oslo', 'Helsinki', 'Tallinn', 'Riga', 'Dublin',
    'Galway', 'Edinburgh', 'Bristol', 'Bruges', 'Ghent', 'Utrecht', 'Hamburg', 'Munich', 'Florence', 'Verona', 'Naples',
    'Ljubljana', 'Split', 'Athens', 'Salzburg', 'Toulouse', 'Bilbao', 'Malaga'];
  const TIMES = ['Dawn', 'Daybreak', 'Sunrise', 'Morning', 'Forenoon', 'Noon', 'Midday', 'Afternoon', 'Teatime', 'Golden Hour',
    'Sunset', 'Dusk', 'Twilight', 'Evening', 'Nightfall', 'Night', 'Midnight', 'Small Hours', 'Blue Hour', 'Moonrise'];
  const INSTANCE_RE = /^[a-z]+[0-9]{4}$/;
  const pick = (arr, rnd) => arr[Math.floor(rnd() * arr.length) % arr.length];
  const digits = (n, rnd) => { let s = ''; for (let i = 0; i < n; i++) s += Math.floor(rnd() * 10) % 10; return s; };

  function instanceId(taken, rnd) {
    rnd = rnd || Math.random;
    const has = typeof taken === 'function' ? taken : (id => !!(taken && taken.has && taken.has(id)));
    for (let i = 0; i < 10000; i++) {
      const id = pick(FOODS, rnd) + digits(4, rnd);
      if (!has(id)) return id;
    }
    throw new Error('no free instance id');
  }
  function canvasName(rnd) {
    rnd = rnd || Math.random;
    return pick(PLACES, rnd) + ' ' + pick(TIMES, rnd) + ' ' + digits(3, rnd);
  }
  return { FOODS, PLACES, TIMES, INSTANCE_RE, instanceId, canvasName };
});
