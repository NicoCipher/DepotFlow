export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.5"
  }
  public: {
    Tables: {
      shop_profile: {
        Row: { id: boolean; business_id: string | null; name: string; address: string; phone: string; logo_url: string }
        Insert: { id?: boolean; name: string; address?: string; phone?: string; logo_url?: string }
        Update: { name?: string; address?: string; phone?: string; logo_url?: string }
        Relationships: []
      }
      sale_empty_decisions: {
        Row: { id: string; sale_id: string; customer_id: string; product_id: string; product_name: string; kind: string; returned_type: string; returned_name: string; owed_type: string; owed_name: string; quantity: number; decision: string; released_at: string | null }
        Insert: { id?: string; sale_id: string; customer_id: string; product_id: string; product_name: string; kind: string; returned_type: string; returned_name: string; owed_type: string; owed_name: string; quantity: number; decision: string; released_at?: string | null }
        Update: { released_at?: string | null }
        Relationships: []
      }
      bottle_deposit_price: {
        Row: {
          amount: number
          id: number
          updated_at: string
        }
        Insert: {
          amount: number
          id?: number
          updated_at?: string
        }
        Update: {
          amount?: number
          id?: number
          updated_at?: string
        }
        Relationships: []
      }
      bottle_obligations: {
        Row: {
          business_id: string | null
          bottle_type: string
          customer_id: string
          quantity: number
        }
        Insert: {
          bottle_type: string
          customer_id: string
          quantity?: number
        }
        Update: {
          bottle_type?: string
          customer_id?: string
          quantity?: number
        }
        Relationships: [
          {
            foreignKeyName: "bottle_obligations_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
        ]
      }
      crate_deposit_prices: {
        Row: {
          complete_crate_amount: number
          crate_only_amount: number | null
          pocket_count: number
          updated_at: string
        }
        Insert: {
          complete_crate_amount: number
          crate_only_amount?: number | null
          pocket_count: number
          updated_at?: string
        }
        Update: {
          complete_crate_amount?: number
          crate_only_amount?: number | null
          pocket_count?: number
          updated_at?: string
        }
        Relationships: []
      }
      crate_obligations: {
        Row: {
          business_id: string | null
          crate_type: string | null
          crate_type_id: string
          customer_id: string
          quantity: number
        }
        Insert: {
          crate_type?: string | null
          crate_type_id: string
          customer_id: string
          quantity?: number
        }
        Update: {
          crate_type?: string | null
          crate_type_id?: string
          customer_id?: string
          quantity?: number
        }
        Relationships: [
          {
            foreignKeyName: "crate_obligations_crate_type_id_fkey"
            columns: ["crate_type_id"]
            isOneToOne: false
            referencedRelation: "crate_types"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "crate_obligations_crate_type_id_fkey"
            columns: ["crate_type_id"]
            isOneToOne: false
            referencedRelation: "known_empty_crates"
            referencedColumns: ["crate_type_id"]
          },
          {
            foreignKeyName: "crate_obligations_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
        ]
      }
      crate_swap_rules: {
        Row: {
          business_id: string | null
          created_at: string
          owed_crate_type_id: string
          returned_crate_type_id: string
        }
        Insert: {
          business_id?: string | null
          created_at?: string
          owed_crate_type_id: string
          returned_crate_type_id: string
        }
        Update: {
          business_id?: string | null
          created_at?: string
          owed_crate_type_id?: string
          returned_crate_type_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "crate_swap_rules_owed_crate_type_id_fkey"
            columns: ["owed_crate_type_id"]
            isOneToOne: false
            referencedRelation: "crate_types"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "crate_swap_rules_owed_crate_type_id_fkey"
            columns: ["owed_crate_type_id"]
            isOneToOne: false
            referencedRelation: "known_empty_crates"
            referencedColumns: ["crate_type_id"]
          },
          {
            foreignKeyName: "crate_swap_rules_returned_crate_type_id_fkey"
            columns: ["returned_crate_type_id"]
            isOneToOne: false
            referencedRelation: "crate_types"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "crate_swap_rules_returned_crate_type_id_fkey"
            columns: ["returned_crate_type_id"]
            isOneToOne: false
            referencedRelation: "known_empty_crates"
            referencedColumns: ["crate_type_id"]
          },
        ]
      }
      crate_types: {
        Row: {
          business_id: string | null
          created_at: string
          empty_family: string | null
          id: string
          is_legacy: boolean
          legacy_key: string | null
          name: string
          pocket_count: number | null
          variant: string | null
        }
        Insert: {
          business_id?: string | null
          created_at?: string
          empty_family?: string | null
          id?: string
          is_legacy?: boolean
          legacy_key?: string | null
          name: string
          pocket_count?: number | null
          variant?: string | null
        }
        Update: {
          business_id?: string | null
          created_at?: string
          empty_family?: string | null
          id?: string
          is_legacy?: boolean
          legacy_key?: string | null
          name?: string
          pocket_count?: number | null
          variant?: string | null
        }
        Relationships: []
      }
      customer_opening_balances: {
        Row: { id: string; business_id: string | null; customer_id: string; request_id: string; amount: number; deposit_amount: number; business_date: string; note: string; crates: Json; bottles: Json; request_payload: Json; created_at: string }
        Insert: { id?: string; business_id?: string | null; customer_id: string; request_id: string; amount: number; deposit_amount?: number; business_date: string; note?: string; crates: Json; bottles: Json; request_payload: Json; created_at?: string }
        Update: { id?: string; business_id?: string | null; customer_id?: string; request_id?: string; amount?: number; deposit_amount?: number; business_date?: string; note?: string; crates?: Json; bottles?: Json; request_payload?: Json; created_at?: string }
        Relationships: [{ foreignKeyName: "customer_opening_balances_customer_id_fkey"; columns: ["customer_id"]; isOneToOne: true; referencedRelation: "customers"; referencedColumns: ["id"] }]
      }
      customer_payments: {
        Row: {
          business_id: string | null
          amount: number
          business_date: string
          created_at: string
          customer_id: string
          id: string
          owed_after: number
          request_id: string
          method: string
          receipt_number: string
          verification_token: string
          receipt_business: Json | null
          receipt_customer_name: string
          receipt_customer_name_source: string
          receipt_status: string
        }
        Insert: {
          business_id?: string | null
          amount: number
          business_date: string
          created_at?: string
          customer_id: string
          id?: string
          owed_after: number
          request_id: string
          method?: string
          receipt_number?: string
          verification_token?: string
          receipt_business?: Json | null
          receipt_customer_name?: string
          receipt_customer_name_source?: string
          receipt_status?: string
        }
        Update: {
          business_id?: string | null
          amount?: number
          business_date?: string
          created_at?: string
          customer_id?: string
          id?: string
          owed_after?: number
          request_id?: string
          method?: string
          receipt_number?: string
          verification_token?: string
          receipt_business?: Json | null
          receipt_customer_name?: string
          receipt_customer_name_source?: string
          receipt_status?: string
        }
        Relationships: [
          {
            foreignKeyName: "customer_payments_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
        ]
      }
      customers: {
        Row: {
          business_id: string | null
          address: string | null
          archived_at: string | null
          business_name: string | null
          created_at: string
          empties_deposit_required: boolean
          id: string
          name: string
          phone: string | null
        }
        Insert: {
          business_id?: string | null
          address?: string | null
          archived_at?: string | null
          business_name?: string | null
          created_at?: string
          empties_deposit_required?: boolean
          id?: string
          name: string
          phone: string | null
        }
        Update: {
          business_id?: string | null
          address?: string | null
          archived_at?: string | null
          business_name?: string | null
          created_at?: string
          empties_deposit_required?: boolean
          id?: string
          name?: string
          phone?: string | null
        }
        Relationships: []
      }
      walk_in_sale_customers: {
        Row: { business_id: string; sale_id: string; customer_id: string; linked_by: string; linked_at: string }
        Insert: never
        Update: never
        Relationships: [
          {
            foreignKeyName: "walk_in_sale_customers_business_id_sale_id_fkey"
            columns: ["business_id", "sale_id"]
            isOneToOne: true
            referencedRelation: "sales"
            referencedColumns: ["business_id", "id"]
          },
        ]
      }
      deposits: {
        Row: {
          amount: number
          customer_id: string
        }
        Insert: {
          amount?: number
          customer_id: string
        }
        Update: {
          amount?: number
          customer_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "deposits_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: true
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
        ]
      }
      empty_bottle_stock: {
        Row: {
          bottle_type: string
          business_id: string | null
          stock_id: string
          quantity: number
        }
        Insert: {
          bottle_type: string
          business_id?: string | null
          stock_id?: string
          quantity?: number
        }
        Update: {
          bottle_type?: string
          business_id?: string | null
          stock_id?: string
          quantity?: number
        }
        Relationships: []
      }
      empty_crate_movements: {
        Row: {
          business_date: string
          crate_type: string | null
          crate_type_id: string
          created_at: string
          id: string
          movement_type: string
          previous_quantity: number | null
          quantity_change: number
          request_id: string
          resulting_quantity: number
        }
        Insert: {
          business_date: string
          crate_type?: string | null
          crate_type_id: string
          created_at?: string
          id?: string
          movement_type: string
          previous_quantity?: number | null
          quantity_change: number
          request_id: string
          resulting_quantity: number
        }
        Update: {
          business_date?: string
          crate_type?: string | null
          crate_type_id?: string
          created_at?: string
          id?: string
          movement_type?: string
          previous_quantity?: number | null
          quantity_change?: number
          request_id?: string
          resulting_quantity?: number
        }
        Relationships: [
          {
            foreignKeyName: "empty_crate_movements_crate_type_id_fkey"
            columns: ["crate_type_id"]
            isOneToOne: false
            referencedRelation: "crate_types"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "empty_crate_movements_crate_type_id_fkey"
            columns: ["crate_type_id"]
            isOneToOne: false
            referencedRelation: "known_empty_crates"
            referencedColumns: ["crate_type_id"]
          },
        ]
      }
      empty_crate_stock: {
        Row: {
          business_id: string | null
          crate_type: string | null
          crate_type_id: string
          quantity: number
        }
        Insert: {
          business_id?: string | null
          crate_type?: string | null
          crate_type_id: string
          quantity?: number
        }
        Update: {
          business_id?: string | null
          crate_type?: string | null
          crate_type_id?: string
          quantity?: number
        }
        Relationships: [
          {
            foreignKeyName: "empty_crate_stock_crate_type_id_fkey"
            columns: ["crate_type_id"]
            isOneToOne: true
            referencedRelation: "crate_types"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "empty_crate_stock_crate_type_id_fkey"
            columns: ["crate_type_id"]
            isOneToOne: true
            referencedRelation: "known_empty_crates"
            referencedColumns: ["crate_type_id"]
          },
        ]
      }
      money_owed: {
        Row: {
          amount: number
          business_id: string | null
          customer_id: string
        }
        Insert: {
          amount?: number
          business_id?: string | null
          customer_id: string
        }
        Update: {
          amount?: number
          business_id?: string | null
          customer_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "money_owed_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: true
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
        ]
      }
      products: {
        Row: {
          business_id: string | null
          bottle_price: number | null
          bottle_type: string | null
          catalogue_product_id: string | null
          bottles_per_crate: number
          bottles_returnable: boolean
          crate_type: string | null
          crate_type_id: string
          created_at: string
          empty_family: string | null
          full_crate_price: number
          half_crate_price: number | null
          is_active: boolean
          id: string
          image_url: string | null
          name: string
          purchase_only: boolean
          quarter_crate_price: number | null
          size: string | null
        }
        Insert: {
          business_id?: string | null
          bottle_price?: number | null
          bottle_type?: string | null
          catalogue_product_id?: string | null
          bottles_per_crate: number
          bottles_returnable: boolean
          crate_type?: string | null
          crate_type_id: string
          created_at?: string
          empty_family?: string | null
          full_crate_price: number
          half_crate_price?: number | null
          is_active?: boolean
          id?: string
          image_url?: string | null
          name: string
          purchase_only?: boolean
          quarter_crate_price?: number | null
          size?: string | null
        }
        Update: {
          business_id?: string | null
          bottle_price?: number | null
          bottle_type?: string | null
          catalogue_product_id?: string | null
          bottles_per_crate?: number
          bottles_returnable?: boolean
          crate_type?: string | null
          crate_type_id?: string
          created_at?: string
          empty_family?: string | null
          full_crate_price?: number
          half_crate_price?: number | null
          is_active?: boolean
          id?: string
          image_url?: string | null
          name?: string
          purchase_only?: boolean
          quarter_crate_price?: number | null
          size?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "products_catalogue_product_id_fkey"
            columns: ["catalogue_product_id"]
            isOneToOne: true
            referencedRelation: "product_catalogue"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "products_crate_type_id_fkey"
            columns: ["crate_type_id"]
            isOneToOne: false
            referencedRelation: "crate_types"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "products_crate_type_id_fkey"
            columns: ["crate_type_id"]
            isOneToOne: false
            referencedRelation: "known_empty_crates"
            referencedColumns: ["crate_type_id"]
          },
        ]
      }
      product_catalogue: {
        Row: {
          id: string
          name: string
          manufacturer: string | null
          image_path: string | null
          created_at: string
        }
        Insert: {
          id?: string
          name: string
          manufacturer?: string | null
          image_path?: string | null
          created_at?: string
        }
        Update: {
          id?: string
          name?: string
          manufacturer?: string | null
          image_path?: string | null
          created_at?: string
        }
        Relationships: []
      }
      product_cost_history: {
        Row: {
          id: string
          owner_user_id: string
          catalogue_product_id: string
          cost_price: number
          effective_on: string
          recorded_at: string
        }
        Insert: {
          id?: string
          owner_user_id: string
          catalogue_product_id: string
          cost_price: number
          effective_on: string
          recorded_at?: string
        }
        Update: {
          id?: string
          owner_user_id?: string
          catalogue_product_id?: string
          cost_price?: number
          effective_on?: string
          recorded_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "product_cost_history_catalogue_product_id_fkey"
            columns: ["catalogue_product_id"]
            isOneToOne: false
            referencedRelation: "product_catalogue"
            referencedColumns: ["id"]
          },
        ]
      }
      product_selling_price_history: {
        Row: {
          id: string
          owner_user_id: string
          catalogue_product_id: string
          selling_price: number
          effective_on: string | null
          source: string
          edit_order: number
          recorded_at: string
        }
        Insert: {
          id?: string
          owner_user_id: string
          catalogue_product_id: string
          selling_price: number
          effective_on?: string | null
          source: string
          edit_order?: never
          recorded_at?: string
        }
        Update: {
          id?: string
          owner_user_id?: string
          catalogue_product_id?: string
          selling_price?: number
          effective_on?: string | null
          source?: string
          edit_order?: never
          recorded_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "product_selling_price_history_catalogue_product_id_fkey"
            columns: ["catalogue_product_id"]
            isOneToOne: false
            referencedRelation: "product_catalogue"
            referencedColumns: ["id"]
          },
        ]
      }
      sale_empty_bottle_returns: {
        Row: {
          bottle_type: string
          quantity: number
          sale_id: string
        }
        Insert: {
          bottle_type: string
          quantity: number
          sale_id: string
        }
        Update: {
          bottle_type?: string
          quantity?: number
          sale_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "sale_empty_bottle_returns_sale_id_fkey"
            columns: ["sale_id"]
            isOneToOne: false
            referencedRelation: "sales"
            referencedColumns: ["id"]
          },
        ]
      }
      sale_empty_crate_returns: {
        Row: {
          crate_type: string
          crate_type_id: string
          quantity: number
          sale_id: string
        }
        Insert: {
          crate_type: string
          crate_type_id: string
          quantity: number
          sale_id: string
        }
        Update: {
          crate_type?: string
          crate_type_id?: string
          quantity?: number
          sale_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "sale_empty_crate_returns_crate_type_id_fkey"
            columns: ["crate_type_id"]
            isOneToOne: false
            referencedRelation: "crate_types"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sale_empty_crate_returns_crate_type_id_fkey"
            columns: ["crate_type_id"]
            isOneToOne: false
            referencedRelation: "known_empty_crates"
            referencedColumns: ["crate_type_id"]
          },
          {
            foreignKeyName: "sale_empty_crate_returns_sale_id_fkey"
            columns: ["sale_id"]
            isOneToOne: false
            referencedRelation: "sales"
            referencedColumns: ["id"]
          },
        ]
      }
      sale_items: {
        Row: {
          business_id: string | null
          bottle_type: string | null
          bottles_per_crate: number
          bottles_returnable: boolean
          bottles_returned: number
          crate_type: string | null
          crate_type_id: string
          crates_out: number
          crates_returned: number
          id: string
          line_total: number
          product_id: string
          product_name: string
          returnable_bottles_out: number | null
          sale_id: string
          total_bottles: number
          whole_crates: number
        }
        Insert: {
          business_id?: string | null
          bottle_type?: string | null
          bottles_per_crate: number
          bottles_returnable: boolean
          bottles_returned?: number
          crate_type?: string | null
          crate_type_id: string
          crates_out?: number
          crates_returned?: number
          id?: string
          line_total: number
          product_id: string
          product_name: string
          returnable_bottles_out?: number | null
          sale_id: string
          total_bottles: number
          whole_crates?: number
        }
        Update: {
          business_id?: string | null
          bottle_type?: string | null
          bottles_per_crate?: number
          bottles_returnable?: boolean
          bottles_returned?: number
          crate_type?: string | null
          crate_type_id?: string
          crates_out?: number
          crates_returned?: number
          id?: string
          line_total?: number
          product_id?: string
          product_name?: string
          returnable_bottles_out?: number | null
          sale_id?: string
          total_bottles?: number
          whole_crates?: number
        }
        Relationships: [
          {
            foreignKeyName: "sale_items_crate_type_id_fkey"
            columns: ["crate_type_id"]
            isOneToOne: false
            referencedRelation: "crate_types"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sale_items_crate_type_id_fkey"
            columns: ["crate_type_id"]
            isOneToOne: false
            referencedRelation: "known_empty_crates"
            referencedColumns: ["crate_type_id"]
          },
          {
            foreignKeyName: "sale_items_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sale_items_sale_id_fkey"
            columns: ["sale_id"]
            isOneToOne: false
            referencedRelation: "sales"
            referencedColumns: ["id"]
          },
        ]
      }
      sale_tender_legs: {
        Row: {
          sale_id: string
          method: string
          sale_amount: number
          old_debt_amount: number
          old_debt_payment_id: string | null
          created_at: string
        }
        Insert: {
          sale_id: string
          method: string
          sale_amount: number
          old_debt_amount: number
          old_debt_payment_id?: string | null
          created_at?: string
        }
        Update: {
          sale_id?: string
          method?: string
          sale_amount?: number
          old_debt_amount?: number
          old_debt_payment_id?: string | null
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "sale_tender_legs_sale_id_fkey"
            columns: ["sale_id"]
            isOneToOne: false
            referencedRelation: "sales"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sale_tender_legs_old_debt_payment_id_fkey"
            columns: ["old_debt_payment_id"]
            isOneToOne: false
            referencedRelation: "customer_payments"
            referencedColumns: ["id"]
          },
        ]
      }
      sales: {
        Row: {
          business_id: string | null
          business_date: string | null
          created_at: string
          customer_id: string
          id: string
          paid_amount: number
          request_id: string | null
          request_payload: Json | null
          total_amount: number
          payment_method: string
          split_request_hash: string | null
          receipt_number: string
          verification_token: string
          receipt_business: Json | null
          account_receipt: Json | null
          receipt_customer_name: string
          receipt_customer_name_source: string
          receipt_status: string
        }
        Insert: {
          business_id?: string | null
          business_date?: string | null
          created_at?: string
          customer_id: string
          id?: string
          paid_amount: number
          request_id?: string | null
          request_payload?: Json | null
          total_amount: number
          payment_method?: string
          split_request_hash?: string | null
          receipt_number?: string
          verification_token?: string
          receipt_business?: Json | null
          account_receipt?: Json | null
          receipt_customer_name?: string
          receipt_customer_name_source?: string
          receipt_status?: string
        }
        Update: {
          business_id?: string | null
          business_date?: string | null
          created_at?: string
          customer_id?: string
          id?: string
          paid_amount?: number
          request_id?: string | null
          request_payload?: Json | null
          total_amount?: number
          payment_method?: string
          split_request_hash?: string | null
          receipt_number?: string
          verification_token?: string
          receipt_business?: Json | null
          account_receipt?: Json | null
          receipt_customer_name?: string
          receipt_customer_name_source?: string
          receipt_status?: string
        }
        Relationships: [
          {
            foreignKeyName: "sales_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
        ]
      }
      stock: {
        Row: {
          product_id: string
          total_bottles: number
        }
        Insert: {
          product_id: string
          total_bottles?: number
        }
        Update: {
          product_id?: string
          total_bottles?: number
        }
        Relationships: [
          {
            foreignKeyName: "stock_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: true
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      stock_movements: {
        Row: {
          bottles_per_crate: number
          business_date: string
          crate_type_id: string | null
          crates: number
          created_at: string
          id: string
          loose_bottles: number
          movement_type: string
          product_id: string
          product_name: string
          quantity_change: number
          request_id: string
          resulting_stock: number
          sale_id: string | null
        }
        Insert: {
          bottles_per_crate: number
          business_date: string
          crate_type_id?: string | null
          crates: number
          created_at?: string
          id?: string
          loose_bottles: number
          movement_type: string
          product_id: string
          product_name: string
          quantity_change: number
          request_id: string
          resulting_stock: number
          sale_id?: string | null
        }
        Update: {
          bottles_per_crate?: number
          business_date?: string
          crate_type_id?: string | null
          crates?: number
          created_at?: string
          id?: string
          loose_bottles?: number
          movement_type?: string
          product_id?: string
          product_name?: string
          quantity_change?: number
          request_id?: string
          resulting_stock?: number
          sale_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "stock_movements_crate_type_id_fkey"
            columns: ["crate_type_id"]
            isOneToOne: false
            referencedRelation: "crate_types"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_movements_crate_type_id_fkey"
            columns: ["crate_type_id"]
            isOneToOne: false
            referencedRelation: "known_empty_crates"
            referencedColumns: ["crate_type_id"]
          },
          {
            foreignKeyName: "stock_movements_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_movements_sale_id_fkey"
            columns: ["sale_id"]
            isOneToOne: false
            referencedRelation: "sales"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      known_empty_crates: {
        Row: {
          crate_type_id: string | null
          empty_family: string | null
          is_legacy: boolean | null
          name: string | null
          pocket_count: number | null
          quantity: number | null
          variant: string | null
        }
        Relationships: []
      }
    }
    Functions: {
      stock_delivery_attempt: {
        Args: { p_business_id: string | null; p_request_id?: string; p_received_on?: string; p_lines?: Json }
        Returns: Json
      }
      commit_stock_delivery_attempt: {
        Args: { p_business_id: string | null; p_request_id: string }
        Returns: Json
      }
      dismiss_stock_delivery_attempt: {
        Args: { p_business_id: string | null; p_request_id: string; p_expect_saved: boolean }
        Returns: boolean
      }
      stock_delivery_overview: {
        Args: { p_business_id: string | null }
        Returns: Json
      }
      record_stock_delivery: {
        Args: { p_business_id: string | null; p_request_id: string; p_received_on: string; p_lines: Json }
        Returns: Json
      }
      owner_depot_crate_selling_prices: {
        Args: { p_business_id: string }
        Returns: Json
      }
      save_depot_crate_selling_price: {
        Args: {
          p_business_id: string
          p_product_id: string
          p_expected_price: number | null
          p_expected_revision: string | null
          p_price: number
        }
        Returns: Json
      }
      record_business_customer_payment: {
        Args: {
          p_business_id: string
          p_request_id: string
          p_customer_id: string
          p_amount: number
          p_business_date: string
          p_method: string
        }
        Returns: Json
      }
      activate_business_after_opening_review: {
        Args: { p_business_id: string; p_request_id: string; p_review_token: string }
        Returns: Json
      }
      business_opening_review_status: {
        Args: { p_business_id: string }
        Returns: Json
      }
      can_activate_business: {
        Args: { p_business_id: string }
        Returns: boolean
      }
      can_record_business_customer_payment: {
        Args: { p_business_id: string }
        Returns: boolean
      }
      can_receive_business_stock: {
        Args: { p_business_id: string }
        Returns: boolean
      }
      receive_business_stock: {
        Args: {
          p_business_id: string
          p_request_id: string
          p_product_id: string
          p_crates: number
          p_expected_stock: number
          p_expected_empties: number
          p_expected_bottles_per_crate: number
          p_expected_crate_type_id: string
          p_business_date: string
        }
        Returns: Json
      }
      preview_business_opening_count_progress: {
        Args: { p_business_id: string }
        Returns: Json
      }
      create_legacy_customer: {
        Args: {
          p_request_id: string
          p_name: string
          p_phone: string
          p_business_name: string | null
          p_address: string | null
        }
        Returns: Json
      }
      attach_walk_in_sale_customer: {
        Args: { p_business_id: string; p_sale_id: string; p_customer_id: string | null; p_request_id: string; p_name: string | null; p_phone: string | null }
        Returns: string
      }
      register_business_customer: {
        Args: {
          p_business_id: string
          p_request_id: string
          p_name: string
          p_phone: string | null
          p_customer_business_name: string | null
          p_address: string | null
        }
        Returns: Json
      }
      can_view_pilot_brought_forward: { Args: { p_business_id: string }; Returns: boolean }
      record_pilot_brought_forward: {
        Args: { p_business_id: string; p_customer_id: string; p_request_id: string; p_amount: number; p_business_date: string; p_note: string }
        Returns: string
      }
      record_business_customer_opening: {
        Args: {
          p_business_id: string
          p_request_id: string
          p_customer_id: string
          p_amount: number
          p_deposit: number
          p_business_date: string
          p_note: string
          p_crates: Json
          p_bottles: Json
        }
        Returns: Json
      }
      can_view_customer_deposit_returns: {
        Args: { p_business_id: string }
        Returns: boolean
      }
      owner_customer_refunds_due: {
        Args: { p_business_id: string; p_customer_id: string }
        Returns: Json
      }
      record_customer_refund_paid: {
        Args: { p_business_id: string; p_customer_id: string; p_refund_key: string; p_request_id: string; p_amount: number; p_method: string; p_transfer_reference?: string }
        Returns: Json
      }
      can_record_customer_deposit_return: {
        Args: { p_business_id: string }
        Returns: boolean
      }
      record_customer_deposit_return: {
        Args: { p_business_id: string; p_customer_id: string; p_sale_id: string; p_product_id: string; p_request_id: string; p_parts: Json }
        Returns: Json
      }
      owner_combined_carry_deposit_checkout_available: {
        Args: { p_business_id: string }
        Returns: boolean
      }
      owner_save_checkout_ordinary_with_bare_crates_and_deposit: {
        Args: { p_business_id:string; p_request_id:string; p_customer_id:string; p_business_date:string;
          p_paid:number; p_payment_method:string; p_lines:Json; p_returned_crates:Json;
          p_returned_bottles:Json; p_selection:Json; p_deposit_revision:number;
          p_deposit_received:number; p_deposit_method:string; p_deposit_agreement:Json }
        Returns: Json
      }
      owner_check_checkout_ordinary_with_bare_crates_and_deposit: {
        Args: { p_business_id:string; p_request_id:string }
        Returns: Json
      }
      record_customer_carrier_deposit_return: {
        Args: { p_business_id: string; p_customer_id: string; p_sale_id: string; p_component_key: string; p_request_id: string; p_parts: Json }
        Returns: Json
      }
      owner_customer_deposit_returns: {
        Args: { p_business_id: string; p_customer_id: string; p_offset?: number; p_open_only?: boolean }
        Returns: Json
      }
      owner_empty_return_handoff: {
        Args: { p_business_id: string; p_review_token?: string }
        Returns: Json
      }
      owner_starting_stock: {
        Args: { p_business_id: string; p_token?: string }
        Returns: Json
      }
      confirm_saved_opening_crates: {
        Args: { p_business_id: string; p_review_token?: string }
        Returns: Json
      }
      correct_depot_bulk_drink_count: {
        Args: {
          p_business_id: string;
          p_catalogue_id: string;
          p_expected_revision: string;
          p_full: number | null;
          p_loose: number;
        };
        Returns: Json;
      };
      read_opening_brewery_empties: { Args: { p_business_id: string }; Returns: Json };
      read_depot_opening_returns: { Args: { p_business_id: string }; Returns: Json };
      read_depot_opening_price_drafts: { Args: { p_business_id: string }; Returns: Json };
      save_depot_opening_price_drafts: { Args: { p_business_id: string; p_selection_revision: string; p_lines: Json }; Returns: Json };
      read_depot_opening_drink_selection: { Args: { p_business_id: string }; Returns: Json };
      save_depot_opening_drink_selection: { Args: { p_business_id: string; p_revision: string | null; p_ids: string[] }; Returns: Json };
      save_depot_opening_returns: { Args: { p_business_id: string; p_version: number; p_revision: string | null; p_counts: Json }; Returns: Json };
      save_opening_brewery_empties: { Args: { p_business_id: string; p_lines: Json }; Returns: Json };
      read_depot_bulk_drink_counts: {
        Args: { p_business_id: string }
        Returns: Json
      }
      save_depot_bulk_drink_counts: {
        Args: { p_business_id: string; p_lines: Json }
        Returns: Json
      }
      read_depot_crate_reference: {
        Args: { p_business_id: string }
        Returns: Json
      }
      read_depot_preprice_opening: {
        Args: { p_business_id: string }
        Returns: Json
      }
      save_depot_preprice_opening: {
        Args: { p_business_id: string; p_catalogue_id: string; p_step: string; p_first: number; p_second: number | null }
        Returns: Json
      }
      supports_exact_opening_drink_count: {
        Args: { p_business_id: string }
        Returns: boolean
      }
      record_business_physical_opening: {
        Args: {
          p_business_id: string
          p_request_id: string
          p_kind: "drink" | "crate" | "bottle"
          p_resource: string
          p_quantity: number
          p_loose: number
          p_pack: number
          p_business_date: string
        }
        Returns: Json
      }
      preview_business_assortment_setup: {
        Args: { p_business_id: string }
        Returns: Json
      }
      create_business_crate_type: {
        Args: {
          p_business_id: string
          p_crate_type_id: string
          p_name: string
          p_empty_family: string
          p_pocket_count: number
          p_variant: string | null
        }
        Returns: string
      }
      add_business_catalogue_drink: {
        Args: {
          p_business_id: string
          p_product_id: string
          p_catalogue_product_id: string
          p_crate_type_id: string
          p_bottles_per_crate: number
          p_full_crate_price: number
          p_half_crate_price: number | null
          p_quarter_crate_price: number | null
          p_bottle_price: number | null
          p_bottles_returnable: boolean
          p_bottle_type: string | null
          p_size: string | null
        }
        Returns: string
      }
      can_register_business: { Args: Record<string, never>; Returns: boolean }
      register_my_business: {
        Args: {
          p_request_id: string
          p_name: string
          p_address: string
          p_phone: string
        }
        Returns: Json
      }
      list_my_businesses_for_setup: {
        Args: Record<string, never>
        Returns: {
          business_id: string
          business_name: string
          business_status: "setup" | "active"
          member_kind: "owner"
        }[]
      }
      depot_loose_retail_price_available: {
        Args: { p_business_id: string }
        Returns: boolean
      }
      depot_exact_checkout_price_version: {
        Args: { p_business_id: string }
        Returns: string | null
      }
      can_use_exact_depot_checkout: {
        Args: { p_business_id: string }
        Returns: boolean
      }
      depot_original_checkout_access: {
        Args: { p_business_id: string }
        Returns: string
      }
      can_record_business_sale: {
        Args: { p_business_id: string }
        Returns: boolean
      }
      owner_depot_deposit_price_settings: {
        Args: { p_business_id: string };
        Returns: Json;
      };
      save_depot_deposit_price_setting: {
        Args: {
          p_business_id: string;
          p_expected_revision: number;
          p_kind: string;
          p_crate_type_id: string | null;
          p_physical_identity: string | null;
          p_full_crate_amount: number | null;
          p_crate_only_amount: number | null;
          p_bottle_amount: number | null;
        };
        Returns: Json;
      };
      owner_issued_crate_exact_capability: {
        Args: { p_business_id: string; p_price_version: string };
        Returns: boolean;
      };
      owner_issued_crate_checkout_capability: {
        Args: { p_business_id: string };
        Returns: Json;
      };
      owner_read_issued_crate_checkout_receipt: {
        Args: { p_business_id: string; p_request_id: string };
        Returns: Json;
      };
      owner_empties_settlement_available: {
        Args: { p_business_id: string };
        Returns: boolean;
      };
      owner_bare_crate_checkout_available: {
        Args: { p_business_id: string };
        Returns: boolean;
      };
      can_use_checkout_extra_empties: {
        Args: { p_business_id: string };
        Returns: boolean;
      };
      preview_checkout_older_empty_balances: {
        Args: {
          p_business_id: string;
          p_customer_id: string;
          p_crate_ids: string[];
          p_bottle_types: string[];
        };
        Returns: Json;
      };
      save_business_sale_with_extra_empties: {
        Args: {
          p_business_id: string;
          p_customer_id: string;
          p_request_id: string;
          p_business_date: string;
          p_paid: number;
          p_payment_method: string;
          p_lines: Json;
          p_reviewed: Json;
          p_tenders?: Json | null;
          p_opening?: number | null;
          p_old_amount?: number | null;
          p_old_method?: string | null;
          p_revision?: number | null;
          p_deposit_amount?: number | null;
          p_deposit_method?: string | null;
        };
        Returns: Json;
      };
      check_business_extra_empties_sale_request: {
        Args: { p_business_id: string; p_request_id: string };
        Returns: Json;
      };
      owner_read_checkout_extra_empties_receipt: {
        Args: { p_business_id: string; p_sale_id: string };
        Returns: Json;
      };
      owner_ordinary_bare_crate_checkout_available: {
        Args: { p_business_id: string };
        Returns: boolean;
      };
      owner_save_checkout_ordinary_with_bare_crates: {
        Args: {
          p_business_id: string; p_request_id: string; p_customer_id: string;
          p_business_date: string; p_paid: number; p_payment_method: string; p_lines: Json;
          p_returned_crates: Json; p_returned_bottles: Json;
          p_selection: Json; p_owes_empties: boolean;
        };
        Returns: Json;
      };
      owner_save_checkout_split_with_bare_crates: {
        Args: {
          p_business_id: string; p_request_id: string; p_customer_id: string;
          p_business_date: string; p_paid: number; p_lines: Json;
          p_returned_crates: Json; p_returned_bottles: Json; p_tenders: Json;
          p_selection: Json; p_owes_empties: boolean;
        };
        Returns: Json;
      };
      owner_check_checkout_split_with_bare_crates: {
        Args: { p_business_id: string; p_request_id: string };
        Returns: Json;
      };
      owner_split_owed_empties_available: {
        Args: { p_business_id: string };
        Returns: boolean;
      };
      owner_checkout_deposit_rates: {
        Args: { p_business_id: string }
        Returns: Json
      }
      review_depot_pilot_opening: {
        Args: { p_depot: string; p_request?: string; p_token?: string; p_stock_checked?: boolean; p_keep_held_separate?: boolean };
        Returns: Json;
      };
      owner_checkout_previous_balance: {
        Args: { p_business_id: string; p_customer_id: string };
        Returns: number;
      };
      can_use_checkout_mixed_previous_balance: {
        Args: { p_business_id: string };
        Returns: boolean;
      };
      save_business_sale_with_mixed_previous_balance: {
        Args: {
          p_business_id: string; p_request_id: string; p_customer_id: string;
          p_business_date: string; p_paid: number; p_lines: Json;
          p_returned_crates: Json; p_returned_bottles: Json;
          p_opening: number; p_old_amount: number; p_full_tenders: Json;
          p_deposit_revision?: number | null; p_deposit_received?: number | null;
          p_deposit_method?: string | null; p_deposit_agreement?: Json;
        };
        Returns: Json;
      };
      save_business_sale_with_previous_balance: {
        Args: {
          p_business_id: string;
          p_request_id: string;
          p_customer_id: string;
          p_business_date: string;
          p_paid: number;
          p_payment_method: string;
          p_lines: Json;
          p_returned_crates: Json;
          p_returned_bottles: Json;
          p_opening: number;
          p_old_amount: number;
          p_old_method: string;
          p_tenders: Json;
          p_deposit_revision: number | null;
          p_deposit_received: number | null;
          p_deposit_method: string | null; p_deposit_agreement?: Json;
        };
        Returns: Json;
      };
      save_business_split_sale: {
        Args: {
          p_business_id: string;
          p_request_id: string;
          p_customer_id: string;
          p_business_date: string;
          p_paid: number;
          p_lines: Json;
          p_returned_crates: Json;
          p_returned_bottles: Json;
          p_tenders: Json;
          p_deposit_revision: number | null;
          p_deposit_received: number | null;
          p_deposit_method: string | null; p_deposit_agreement?: Json;
        };
        Returns: Json;
      };
      save_business_split_sale_with_empties_owed: {
        Args: {
          p_business_id: string; p_request_id: string; p_customer_id: string;
          p_business_date: string; p_paid: number; p_lines: Json;
          p_returned_crates: Json; p_returned_bottles: Json; p_tenders: Json;
        };
        Returns: Json;
      };
      owner_deposit_agreement_available: { Args: { p_business_id: string }; Returns: boolean };
      save_business_sale_with_deposit: {
        Args: { p_business_id: string; p_request_id: string; p_customer_id: string; p_business_date: string; p_paid: number; p_payment_method: string; p_lines: Json; p_returned_crates: Json; p_returned_bottles: Json; p_deposit_revision: number; p_deposit_received: number; p_deposit_method: string; p_deposit_agreement?: Json }
        Returns: Json
      }
      save_business_sale_with_optional_deposit: {
        Args: { p_business_id: string; p_request_id: string; p_customer_id: string; p_business_date: string; p_paid: number; p_payment_method: string; p_lines: Json; p_returned_crates: Json; p_returned_bottles: Json; p_deposit_revision: number; p_deposit_received: number; p_deposit_method: string; p_deposit_agreement?: Json }
        Returns: Json
      }
      check_business_deposit_sale_request: {
        Args: { p_business_id: string; p_request_id: string; p_close?: boolean }
        Returns: Json
      }
      save_business_sale_with_change_and_extra_crate: {
        Args: { p_business_id: string; p_request_id: string; p_customer_id: string; p_business_date: string;
          p_sale_paid: number; p_lines: Json; p_returned_bottles: Json; p_received_cash: number;
          p_received_transfer: number; p_change_owed: number; p_crate_type_id: string; p_crate_pockets: number;
          p_crate_family: string; p_reviewed_crate_stock: number }
        Returns: Json
      }
      owner_save_issued_crate_checkout: {
        Args: { p_business_id: string; p_request_id: string; p_customer_id: string; p_business_date: string;
          p_sale_paid: number; p_lines: Json; p_returned_bottles: Json; p_received_cash: number;
          p_received_transfer: number; p_change_owed: number; p_crate_type_id: string; p_crate_pockets: number;
          p_crate_family: string; p_reviewed_crate_stock: number }
        Returns: Json
      }
      owner_save_issued_crate_checkout_exact: {
        Args: { p_business_id: string; p_request_id: string; p_customer_id: string; p_business_date: string;
          p_sale_paid: number; p_lines: Json; p_returned_bottles: Json; p_received_cash: number;
          p_received_transfer: number; p_change_owed: number; p_crate_type_id: string; p_crate_pockets: number;
          p_crate_family: string; p_reviewed_crate_stock: number; p_price_version: string }
        Returns: Json
      }
      read_business_customer_money_position: {
        Args: { p_business_id: string; p_customer_id: string };
        Returns: Json;
      };
      record_business_customer_change_status: {
        Args: { p_business_id: string; p_customer_id: string; p_sale_id: string; p_request_id: string; p_kind: string };
        Returns: string;
      };
      check_business_sale_change_and_extra_crate: {
        Args: { p_business_id: string; p_request_id: string }
        Returns: Json
      }
      check_business_sale_request: {
        Args: { p_business_id: string; p_request_id: string; p_close?: boolean }
        Returns: Json
      }
      can_record_walk_in_sale: {
        Args: { p_business_id: string }
        Returns: boolean
      }
      save_walk_in_sale: {
        Args: { p_business_id: string; p_request_id: string; p_business_date: string; p_paid: number;
          p_payment_method: string; p_lines: Json; p_returned_crates: Json; p_returned_bottles: Json }
        Returns: Json
      }
      save_business_sale_with_empties_owed: {
        Args: { p_business_id: string; p_request_id: string; p_customer_id: string; p_business_date: string;
          p_paid: number; p_payment_method: string; p_lines: Json; p_returned_crates: Json; p_returned_bottles: Json }
        Returns: Json
      }
      save_business_sale_v2: {
        Args: {
          p_business_id: string
          p_request_id: string
          p_customer_id: string
          p_business_date: string
          p_paid: number
          p_payment_method: string
          p_lines: Json
          p_returned_crates: Json
          p_returned_bottles: Json
        }
        Returns: Json
      }
      preview_business_opening_readiness: {
        Args: { p_business_id: string }
        Returns: Json
      }
      prepare_business_opening_review: {
        Args: { p_business_id: string }
        Returns: Json
      }
      confirm_business_opening_review: {
        Args: {
          p_business_id: string
          p_request_id: string
          p_review_token: string
          p_confirmed_business_name: string
          p_stock_checked: boolean
          p_customer_debts_checked: boolean
          p_refundable_deposits_checked: boolean
          p_customer_empties_checked: boolean
          p_zero_history_checked: boolean
        }
        Returns: Json
      }
      set_shop_drink_active: { Args: { p_id: string; p_active: boolean; p_expected_active: boolean }; Returns: boolean }
      customer_records: {
        Args: { p_from: string; p_to: string; p_kind: string; p_method: string; p_search: string; p_limit: number; p_cursor?: Json | null; p_before?: boolean }
        Returns: Json
      }
      customer_return_record: { Args: { p_id: string }; Returns: Json }
      customer_recent_activity: { Args: { p_customer: string }; Returns: Json }
      customer_account_snapshot: {
        Args: { p_customer_ids: string[] }
        Returns: { customer_id: string; crates_owed: number; bottles_owed: number; held_entries: number }[]
      }
      set_catalogue_product_image: {
        Args: { p_catalogue_id: string; p_expected_path: string | null; p_new_path: string; p_new_url: string }
        Returns: boolean
      }
      record_customer_empty_return: { Args: { p_request_id: string; p_customer_id: string; p_crates: Json; p_bottles: Json; p_release_ids: string[] }; Returns: undefined }
      save_business_details: { Args: { p_name: string; p_address: string; p_phone: string; p_logo_url: string }; Returns: undefined }
      release_held_empties: { Args: { p_id: string }; Returns: undefined }
      delete_unused_crate_type: { Args: { p_id: string }; Returns: undefined }
      create_legacy_crate_type: {
        Args: {
          p_request_id: string
          p_name: string
          p_empty_family: string
          p_pocket_count: number
          p_variant: string | null
        }
        Returns: string
      }
      create_legacy_product: {
        Args: {
          p_request_id: string
          p_name: string
          p_size: string | null
          p_image_url: string | null
          p_crate_type_id: string
          p_bottles_per_crate: number
          p_full_crate_price: number
          p_half_crate_price: number | null
          p_quarter_crate_price: number | null
          p_bottle_price: number | null
          p_bottles_returnable: boolean
          p_bottle_type: string | null
          p_catalogue_product_id: string | null
        }
        Returns: string
      }
      create_crate_type: {
        Args: {
          p_empty_family: string
          p_id: string
          p_name: string
          p_pocket_count: number
          p_variant: string
        }
        Returns: string
      }
      edit_crate_type: {
        Args: {
          p_empty_family: string
          p_id: string
          p_name: string
          p_pocket_count: number
          p_variant: string
        }
        Returns: string
      }
      is_shop_owner: { Args: never; Returns: boolean }
      receive_stock: {
        Args: {
          p_business_date: string
          p_crates: number
          p_expected_bottles_per_crate: number
          p_expected_crate_type_id: string
          p_expected_empties: number
          p_expected_stock: number
          p_product_id: string
          p_request_id: string
        }
        Returns: Json
      }
      manager_snapshot: { Args: { p_day: string }; Returns: Json }
      store_activity: { Args: { p_from: string; p_to: string; p_customer: string | null; p_type: string; p_limit: number; p_offset: number }; Returns: Json }
      verify_receipt: { Args: { p_token: string }; Returns: Json }
      record_opening_balances: { Args: { p_request_id: string; p_customer_id: string; p_amount: number; p_business_date: string; p_note: string; p_crates: Json; p_bottles: Json }; Returns: string }
      record_payment: {
        Args: {
          p_method: string
          p_amount: number
          p_business_date: string
          p_customer_id: string
          p_request_id: string
        }
        Returns: Json
      }
      check_split_sale_request: {
        Args: { p_request_id: string }
        Returns: Json
      }
      save_sale_multi_tender: {
        Args: {
          p_request_id: string
          p_customer_id: string
          p_business_date: string
          p_paid: number
          p_lines: Json
          p_returned_crates: Json
          p_returned_bottles: Json
          p_old_debt_paid: number
          p_tenders: Json
        }
        Returns: Json
      }
      save_sale_split_tender: {
        Args: {
          p_request_id: string
          p_customer_id: string
          p_business_date: string
          p_paid: number
          p_lines: Json
          p_returned_crates: Json
          p_returned_bottles: Json
          p_old_debt_paid: number
          p_tenders: Json
        }
        Returns: Json
      }
      save_sale_with_old_debt_payment: {
        Args: {
          p_payment_method: string
          p_business_date: string
          p_customer_id: string
          p_lines: Json
          p_paid: number
          p_request_id: string
          p_returned_bottles: Json
          p_returned_crates: Json
          p_old_debt_paid: number
        }
        Returns: Json
      }
      save_sale_v2: {
        Args: {
          p_payment_method: string
          p_business_date: string
          p_customer_id: string
          p_lines: Json
          p_paid: number
          p_request_id: string
          p_returned_bottles: Json
          p_returned_crates: Json
        }
        Returns: Json
      }
      set_bottle_deposit_price: {
        Args: { p_amount: number }
        Returns: undefined
      }
      set_crate_deposit_price: {
        Args: {
          p_complete_amount: number
          p_crate_only_amount?: number
          p_pocket_count: number
        }
        Returns: undefined
      }
      set_crate_swap_rules: {
        Args: {
          p_owed_crate_type_id: string
          p_returned_crate_type_ids: string[]
        }
        Returns: undefined
      }
      set_current_stock: {
        Args: {
          p_business_date: string
          p_crates: number
          p_expected_bottles_per_crate: number
          p_expected_stock: number
          p_loose_bottles: number
          p_product_id: string
          p_request_id: string
        }
        Returns: Json
      }
      set_empty_crate_count: {
        Args: {
          p_business_date: string
          p_crate_type_id: string
          p_expected_quantity: number
          p_quantity: number
          p_request_id: string
        }
        Returns: Json
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const
