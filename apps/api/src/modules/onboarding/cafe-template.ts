/** One dish of the starter café menu. Price in rupees. */
export interface TemplateDish {
  name: string;
  description: string;
  price: number;
  isVeg: boolean;
  isEgg?: boolean;
  station: "hot_kitchen" | "cold_kitchen" | "bar" | "dessert";
}

/** The 24 popular dishes of "Start from a café template", by category. */
export const CAFE_TEMPLATE: { category: string; dishes: TemplateDish[] }[] = [
  {
    category: "Hot coffee",
    dishes: [
      { name: "Espresso", description: "A double shot of our house blend", price: 120, isVeg: true, station: "bar" },
      { name: "Americano", description: "Espresso topped with hot water", price: 140, isVeg: true, station: "bar" },
      { name: "Cappuccino", description: "Espresso, steamed milk and thick foam", price: 170, isVeg: true, station: "bar" },
      { name: "Café latte", description: "Espresso with silky steamed milk", price: 180, isVeg: true, station: "bar" },
      { name: "Filter coffee", description: "South Indian decoction with frothy milk", price: 90, isVeg: true, station: "bar" },
    ],
  },
  {
    category: "Cold coffee & shakes",
    dishes: [
      { name: "Classic cold coffee", description: "Blended with milk and ice", price: 190, isVeg: true, station: "bar" },
      { name: "Iced Americano", description: "Espresso over ice", price: 160, isVeg: true, station: "bar" },
      { name: "Chocolate shake", description: "Thick shake with chocolate ice cream", price: 210, isVeg: true, station: "bar" },
      { name: "Oreo shake", description: "Vanilla ice cream blended with Oreo", price: 220, isVeg: true, station: "bar" },
    ],
  },
  {
    category: "Tea & more",
    dishes: [
      { name: "Masala chai", description: "Ginger and cardamom milk tea", price: 70, isVeg: true, station: "bar" },
      { name: "Lemon iced tea", description: "Fresh lemon, mint and black tea", price: 140, isVeg: true, station: "bar" },
      { name: "Hot chocolate", description: "Rich cocoa with steamed milk", price: 180, isVeg: true, station: "bar" },
    ],
  },
  {
    category: "Breakfast",
    dishes: [
      { name: "Masala omelette", description: "Three eggs, onion, tomato and chilli, with toast", price: 160, isVeg: false, isEgg: true, station: "hot_kitchen" },
      { name: "Avocado toast", description: "Sourdough, smashed avocado and chilli flakes", price: 260, isVeg: true, station: "cold_kitchen" },
      { name: "Pancake stack", description: "Three pancakes with maple syrup and butter", price: 220, isVeg: false, isEgg: true, station: "hot_kitchen" },
      { name: "Poha", description: "Flattened rice with peanuts and curry leaves", price: 120, isVeg: true, station: "hot_kitchen" },
    ],
  },
  {
    category: "Sandwiches & burgers",
    dishes: [
      { name: "Veg club sandwich", description: "Triple-decker with veggies, cheese and fries", price: 210, isVeg: true, station: "hot_kitchen" },
      { name: "Chicken club sandwich", description: "Grilled chicken, egg, lettuce and fries", price: 260, isVeg: false, station: "hot_kitchen" },
      { name: "Paneer tikka sandwich", description: "Tandoori paneer and mint mayo", price: 230, isVeg: true, station: "hot_kitchen" },
      { name: "Crispy chicken burger", description: "Fried chicken, slaw and spicy mayo", price: 270, isVeg: false, station: "hot_kitchen" },
    ],
  },
  {
    category: "Pasta & mains",
    dishes: [
      { name: "Penne arrabbiata", description: "Spicy tomato sauce with basil", price: 280, isVeg: true, station: "hot_kitchen" },
      { name: "Alfredo pasta", description: "Creamy white sauce with mushrooms", price: 300, isVeg: true, station: "hot_kitchen" },
    ],
  },
  {
    category: "Desserts",
    dishes: [
      { name: "Chocolate brownie", description: "Warm brownie with chocolate sauce", price: 150, isVeg: false, isEgg: true, station: "dessert" },
      { name: "Blueberry cheesecake", description: "Baked cheesecake with blueberry topping", price: 240, isVeg: false, isEgg: true, station: "dessert" },
    ],
  },
];

/** HSN/SAC for restaurant service. */
export const RESTAURANT_SAC = "996331";
