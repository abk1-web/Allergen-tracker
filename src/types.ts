export type FoodStatus = 'none' | 'cleared' | 'try' | 'symptom';

export type AllergenType = 'egg' | 'milk';

export type ConditionStatus = 'clear' | 'watch' | 'symptom';

export type SyncState = 'idle' | 'syncing' | 'synced' | 'error';

export type ActiveTab = 'calc' | 'logs';

export type StatusFilter = 'all' | 'cleared' | 'try' | 'symptom';

export interface InitialFoodItem {
  name: string;
  maker: string;
  egg: number;
  milk: number;
  defaultStatus?: FoodStatus;
  defaultNote?: string;
}

export interface CustomFoodRecord {
  status: FoodStatus;
  note: string;
  updatedAt: string;
}

export interface FoodItem extends InitialFoodItem {
  status: FoodStatus;
  note: string;
  updatedAt: string;
}

export interface CartItem extends FoodItem {
  quantity: number;
  id: number;
}

export interface MealLog {
  timestamp: string;
  items: string;
  totalEgg: number;
  totalMilk: number;
  conditionStatus: string;
  symptoms: string;
  memo: string;
}

export interface Thresholds {
  egg: number;
  milk: number;
}

export interface LevelOption {
  id: number;
  label: string;
  min: number;
  max: number;
}
