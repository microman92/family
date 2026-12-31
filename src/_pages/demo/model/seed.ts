const categories = ['Продукты', 'Дом', 'Уход'];
const products = [
  'Яблоки',
  'Груши',
  'Рис',
  'Молоко',
  'Мука',
  'Морковь',
  'Хлеб',
  'Сыр',
  'Чай',
  'Кофе',
  'Масло',
  'Орехи',
  'Салфетки',
  'Губки',
  'Полотенца',
  'Лампы',
  'Фольга',
  'Контейнеры',
  'Бумага',
  'Пакеты',
  'Батарейки',
  'Свечи',
  'Вешалки',
  'Кружки',
  'Мыло',
  'Шампунь',
  'Зубные щётки',
  'Крем',
  'Зубная паста',
  'Кондиционер',
  'Бальзам',
  'Ватные диски',
  'Гель',
  'Расчёски',
  'Пластыри',
  'Влажные салфетки',
];
const accounts = ['Карта', 'Наличные'];
const day = (index: number) => new Date(Date.UTC(2026, 8, 1 + index)).toISOString().slice(0, 10);
type Entry = { date: string; account: string; amount: number; label: string; category: string };
type Item = { name: string; category: string; quantity: number; bought: number; price: number };
function purchase(item: Item, count: number, index: number): Entry {
  return {
    date: day(index),
    account: accounts[index % 2]!,
    amount: -item.price * count,
    label: item.name + ' × ' + count,
    category: item.category,
  };
}
export function seed() {
  const items = products.map((name, i) => ({
    name,
    category: categories[Math.floor(i / 12)]!,
    quantity: 3,
    bought: [0, 1, 3][i % 3]!,
    price: 5000 + ((i * 7) % 29) * 1500,
  }));
  const ledger: Entry[] = accounts.map((account, i) => ({
    date: day(0),
    label: 'Доход',
    category: 'Доход',
    account,
    amount: [3800000, 1800000][i]!,
  }));
  items.forEach((item, i) => {
    if (item.bought) ledger.push(purchase(item, item.bought, i + 1));
  });
  return {
    is_demo: true,
    items,
    ledger,
    accounts,
    budgets: categories.map((name, i) => ({ name, limit: [1200000, 800000, 650000][i]! })),
    debts: [
      {
        name: 'Вернуть за ремонт',
        payments: [
          [day(45), 150000],
          [day(75), 150000],
        ],
      },
      {
        name: 'Получить за билеты',
        payments: [
          [day(48), 90000],
          [day(62), 90000],
        ],
      },
    ],
    goals: [
      { name: 'Отпуск', target: 8000000 },
      { name: 'Велосипед', target: 2300000 },
    ],
    bills: ['Интернет · 120 000 сум, 5-го числа', 'Связь · 65 000 сум, 10-го числа'],
    events: ['12 октября · День рождения бабушки', '18 октября · Поездка в горы'],
    tasks: ['Заказать торт', 'Проверить велосипеды'],
    notes: ['На пикник взять термос и плед', 'Торт без орехов'],
  };
}
export type DemoFamily = ReturnType<typeof seed>;
export function buy(family: DemoFamily, item: Item): DemoFamily {
  const count = item.quantity - item.bought;
  if (!count || !family.items.includes(item)) return family;
  return {
    ...family,
    items: family.items.map((row) => (row === item ? { ...row, bought: row.quantity } : row)),
    ledger: [...family.ledger, purchase(item, count, 39)],
  };
}
