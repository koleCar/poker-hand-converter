export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  public: {
    Tables: {
      account_data_inventory: {
        Row: {
          export: string
          export_file: string | null
          export_key: string[] | null
          export_omit: string[]
          export_reader: string | null
          export_section: string | null
          kind: string
          name: string
          note: string
          on_delete: string
          owner_columns: string[]
        }
        Insert: {
          export: string
          export_file?: string | null
          export_key?: string[] | null
          export_omit?: string[]
          export_reader?: string | null
          export_section?: string | null
          kind: string
          name: string
          note: string
          on_delete: string
          owner_columns: string[]
        }
        Update: {
          export?: string
          export_file?: string | null
          export_key?: string[] | null
          export_omit?: string[]
          export_reader?: string | null
          export_section?: string | null
          kind?: string
          name?: string
          note?: string
          on_delete?: string
          owner_columns?: string[]
        }
        Relationships: []
      }
      account_deletions: {
        Row: {
          attempts: number
          billing_done_at: string | null
          completed_at: string | null
          content_done_at: string | null
          hands_done_at: string | null
          last_error: string | null
          requested_at: string
          storage_done_at: string | null
          updated_at: string
          user_id: string
        }
        Insert: {
          attempts?: number
          billing_done_at?: string | null
          completed_at?: string | null
          content_done_at?: string | null
          hands_done_at?: string | null
          last_error?: string | null
          requested_at?: string
          storage_done_at?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          attempts?: number
          billing_done_at?: string | null
          completed_at?: string | null
          content_done_at?: string | null
          hands_done_at?: string | null
          last_error?: string | null
          requested_at?: string
          storage_done_at?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      analysis_checker_hands: {
        Row: {
          analysis_version: string
          big_blind: number | null
          currency: string
          game_format: string
          hand_id: string
          hero_position: string
          membership_version: string
          owner_id: string
          played_at: string | null
          pot_type: string
          saved_at: string
          site: string
        }
        Insert: {
          analysis_version: string
          big_blind?: number | null
          currency: string
          game_format: string
          hand_id: string
          hero_position: string
          membership_version: string
          owner_id: string
          played_at?: string | null
          pot_type: string
          saved_at?: string
          site: string
        }
        Update: {
          analysis_version?: string
          big_blind?: number | null
          currency?: string
          game_format?: string
          hand_id?: string
          hero_position?: string
          membership_version?: string
          owner_id?: string
          played_at?: string | null
          pot_type?: string
          saved_at?: string
          site?: string
        }
        Relationships: [
          {
            foreignKeyName: "analysis_checker_hands_hand_id_analysis_version_fkey"
            columns: ["hand_id", "analysis_version"]
            isOneToOne: true
            referencedRelation: "hand_analysis"
            referencedColumns: ["hand_id", "analysis_version"]
          },
        ]
      }
      analysis_checker_rows: {
        Row: {
          action_index: number
          analysis_version: string
          best_in: boolean | null
          big_blind: number | null
          currency: string
          ev_loss_bb: number
          game_format: string
          hand_class: string
          hand_id: string
          hero_position: string
          membership_version: string
          multiway: boolean
          ord: number
          owner_id: string
          played_at: string | null
          pot_type: string
          ref_share: number | null
          site: string
          size: string
          spot: string
          stat: string
          taken: boolean
        }
        Insert: {
          action_index: number
          analysis_version: string
          best_in?: boolean | null
          big_blind?: number | null
          currency: string
          ev_loss_bb: number
          game_format: string
          hand_class: string
          hand_id: string
          hero_position: string
          membership_version: string
          multiway: boolean
          ord: number
          owner_id: string
          played_at?: string | null
          pot_type: string
          ref_share?: number | null
          site: string
          size: string
          spot: string
          stat: string
          taken: boolean
        }
        Update: {
          action_index?: number
          analysis_version?: string
          best_in?: boolean | null
          big_blind?: number | null
          currency?: string
          ev_loss_bb?: number
          game_format?: string
          hand_class?: string
          hand_id?: string
          hero_position?: string
          membership_version?: string
          multiway?: boolean
          ord?: number
          owner_id?: string
          played_at?: string | null
          pot_type?: string
          ref_share?: number | null
          site?: string
          size?: string
          spot?: string
          stat?: string
          taken?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "analysis_checker_rows_hand_id_analysis_version_ord_fkey"
            columns: ["hand_id", "analysis_version", "ord"]
            isOneToOne: false
            referencedRelation: "decision_analysis"
            referencedColumns: ["hand_id", "analysis_version", "ord"]
          },
        ]
      }
      analysis_graded_sites: {
        Row: {
          analysis_version: string
          big_blind: number | null
          chart_hands: number
          currency: string
          currency_minor_units: number
          graded_hands: number
          node_hands: number
          owner_id: string
          site: string
          small_blind: number | null
        }
        Insert: {
          analysis_version: string
          big_blind?: number | null
          chart_hands: number
          currency: string
          currency_minor_units: number
          graded_hands: number
          node_hands: number
          owner_id: string
          site: string
          small_blind?: number | null
        }
        Update: {
          analysis_version?: string
          big_blind?: number | null
          chart_hands?: number
          currency?: string
          currency_minor_units?: number
          graded_hands?: number
          node_hands?: number
          owner_id?: string
          site?: string
          small_blind?: number | null
        }
        Relationships: []
      }
      analysis_hand_rows: {
        Row: {
          analysis_version: string
          approximations: string[]
          big_blind: number | null
          chart_graded: number
          currency: string
          currency_minor_units: number
          ev_loss_bb: number | null
          ev_loss_pot: number | null
          flag_codes: string[]
          flag_count: number
          g_blunder: number
          g_ev_bb: number
          g_ev_pot: number
          g_mistake: number
          g_mistakes: number
          g_non_perfect: number
          g_score_sq: number
          g_score_sum: number
          game_format: string
          grade: string | null
          graded: number
          hand_id: string
          hero_position: string | null
          hero_profit: number | null
          node_decisions: number
          owner_id: string
          played_at: string | null
          pot_type: string | null
          reason: string | null
          score: number | null
          site: string
          small_blind: number | null
          status: string
          streets: number
          worst_flag: string | null
        }
        Insert: {
          analysis_version: string
          approximations: string[]
          big_blind?: number | null
          chart_graded?: number
          currency: string
          currency_minor_units: number
          ev_loss_bb?: number | null
          ev_loss_pot?: number | null
          flag_codes?: string[]
          flag_count: number
          g_blunder?: number
          g_ev_bb?: number
          g_ev_pot?: number
          g_mistake?: number
          g_mistakes?: number
          g_non_perfect?: number
          g_score_sq?: number
          g_score_sum?: number
          game_format: string
          grade?: string | null
          graded?: number
          hand_id: string
          hero_position?: string | null
          hero_profit?: number | null
          node_decisions?: number
          owner_id: string
          played_at?: string | null
          pot_type?: string | null
          reason?: string | null
          score?: number | null
          site: string
          small_blind?: number | null
          status: string
          streets?: number
          worst_flag?: string | null
        }
        Update: {
          analysis_version?: string
          approximations?: string[]
          big_blind?: number | null
          chart_graded?: number
          currency?: string
          currency_minor_units?: number
          ev_loss_bb?: number | null
          ev_loss_pot?: number | null
          flag_codes?: string[]
          flag_count?: number
          g_blunder?: number
          g_ev_bb?: number
          g_ev_pot?: number
          g_mistake?: number
          g_mistakes?: number
          g_non_perfect?: number
          g_score_sq?: number
          g_score_sum?: number
          game_format?: string
          grade?: string | null
          graded?: number
          hand_id?: string
          hero_position?: string | null
          hero_profit?: number | null
          node_decisions?: number
          owner_id?: string
          played_at?: string | null
          pot_type?: string | null
          reason?: string | null
          score?: number | null
          site?: string
          small_blind?: number | null
          status?: string
          streets?: number
          worst_flag?: string | null
        }
        Relationships: []
      }
      analysis_leak_rows: {
        Row: {
          action_index: number
          analysis_version: string
          big_blind: number | null
          chart_set: string
          chosen_action: string | null
          currency: string
          currency_minor_units: number
          day: string
          ev_bb_null: boolean
          ev_loss_bb: number
          ev_loss_pot: number
          ev_pot_null: boolean
          game_format: string
          grade: string | null
          hand_class: string | null
          hand_id: string
          hero_position: string
          node_line: string | null
          node_scenario: string | null
          node_set: string | null
          ord: number
          owner_id: string
          played_at: string | null
          pot_type: string
          score: number | null
          site: string
          small_blind: number | null
          source: string
          spot_key: string
          status: string
          street: string
        }
        Insert: {
          action_index: number
          analysis_version: string
          big_blind?: number | null
          chart_set: string
          chosen_action?: string | null
          currency: string
          currency_minor_units: number
          day: string
          ev_bb_null: boolean
          ev_loss_bb: number
          ev_loss_pot: number
          ev_pot_null: boolean
          game_format: string
          grade?: string | null
          hand_class?: string | null
          hand_id: string
          hero_position: string
          node_line?: string | null
          node_scenario?: string | null
          node_set?: string | null
          ord: number
          owner_id: string
          played_at?: string | null
          pot_type: string
          score?: number | null
          site: string
          small_blind?: number | null
          source: string
          spot_key: string
          status: string
          street: string
        }
        Update: {
          action_index?: number
          analysis_version?: string
          big_blind?: number | null
          chart_set?: string
          chosen_action?: string | null
          currency?: string
          currency_minor_units?: number
          day?: string
          ev_bb_null?: boolean
          ev_loss_bb?: number
          ev_loss_pot?: number
          ev_pot_null?: boolean
          game_format?: string
          grade?: string | null
          hand_class?: string | null
          hand_id?: string
          hero_position?: string
          node_line?: string | null
          node_scenario?: string | null
          node_set?: string | null
          ord?: number
          owner_id?: string
          played_at?: string | null
          pot_type?: string
          score?: number | null
          site?: string
          small_blind?: number | null
          source?: string
          spot_key?: string
          status?: string
          street?: string
        }
        Relationships: []
      }
      analysis_leak_stake_totals: {
        Row: {
          analysis_version: string
          big_blind: number | null
          chart_set: string
          currency: string
          decisions: number
          ev_loss_bb: number
          ev_loss_pot: number
          g_blunder: number
          g_mistake: number
          hands: number
          mistakes: number
          non_perfect: number
          owner_id: string
          score_sq: number
          score_sum: number
          site: string
          spot_key: string
        }
        Insert: {
          analysis_version: string
          big_blind?: number | null
          chart_set: string
          currency: string
          decisions: number
          ev_loss_bb: number
          ev_loss_pot: number
          g_blunder: number
          g_mistake: number
          hands: number
          mistakes: number
          non_perfect: number
          owner_id: string
          score_sq: number
          score_sum: number
          site: string
          spot_key: string
        }
        Update: {
          analysis_version?: string
          big_blind?: number | null
          chart_set?: string
          currency?: string
          decisions?: number
          ev_loss_bb?: number
          ev_loss_pot?: number
          g_blunder?: number
          g_mistake?: number
          hands?: number
          mistakes?: number
          non_perfect?: number
          owner_id?: string
          score_sq?: number
          score_sum?: number
          site?: string
          spot_key?: string
        }
        Relationships: []
      }
      analysis_leak_totals: {
        Row: {
          analysis_version: string
          chart_set: string
          decisions: number
          ev_loss_bb: number
          ev_loss_pot: number
          g_blunder: number
          g_mistake: number
          game_format: string
          hands: number
          hero_position: string
          mistakes: number
          non_perfect: number
          owner_id: string
          pot_type: string
          score_sq: number
          score_sum: number
          spot_key: string
        }
        Insert: {
          analysis_version: string
          chart_set: string
          decisions: number
          ev_loss_bb: number
          ev_loss_pot: number
          g_blunder: number
          g_mistake: number
          game_format: string
          hands: number
          hero_position: string
          mistakes: number
          non_perfect: number
          owner_id: string
          pot_type: string
          score_sq: number
          score_sum: number
          spot_key: string
        }
        Update: {
          analysis_version?: string
          chart_set?: string
          decisions?: number
          ev_loss_bb?: number
          ev_loss_pot?: number
          g_blunder?: number
          g_mistake?: number
          game_format?: string
          hands?: number
          hero_position?: string
          mistakes?: number
          non_perfect?: number
          owner_id?: string
          pot_type?: string
          score_sq?: number
          score_sum?: number
          spot_key?: string
        }
        Relationships: []
      }
      analysis_month_hands: {
        Row: {
          analysis_version: string
          hands: number
          month: string
          owner_id: string
        }
        Insert: {
          analysis_version: string
          hands: number
          month: string
          owner_id: string
        }
        Update: {
          analysis_version?: string
          hands?: number
          month?: string
          owner_id?: string
        }
        Relationships: []
      }
      analysis_overview_decisions: {
        Row: {
          analysis_version: string
          decisions: number
          defended: number
          ev_bb_n: number
          ev_bb_sum: number
          ev_pot_n: number
          ev_pot_sum: number
          facing: number
          game_format: string
          grade: string
          hero_position: string
          mdf_n: number
          mdf_sum: number
          owner_id: string
          pot_type: string
          reason: string
          scenario: string
          score_n: number
          score_sum: number
          status: string
          street: string
          worst_flag: string
        }
        Insert: {
          analysis_version: string
          decisions: number
          defended: number
          ev_bb_n: number
          ev_bb_sum: number
          ev_pot_n: number
          ev_pot_sum: number
          facing: number
          game_format: string
          grade: string
          hero_position: string
          mdf_n: number
          mdf_sum: number
          owner_id: string
          pot_type: string
          reason: string
          scenario: string
          score_n: number
          score_sum: number
          status: string
          street: string
          worst_flag: string
        }
        Update: {
          analysis_version?: string
          decisions?: number
          defended?: number
          ev_bb_n?: number
          ev_bb_sum?: number
          ev_pot_n?: number
          ev_pot_sum?: number
          facing?: number
          game_format?: string
          grade?: string
          hero_position?: string
          mdf_n?: number
          mdf_sum?: number
          owner_id?: string
          pot_type?: string
          reason?: string
          scenario?: string
          score_n?: number
          score_sum?: number
          status?: string
          street?: string
          worst_flag?: string
        }
        Relationships: []
      }
      analysis_overview_flags: {
        Row: {
          analysis_version: string
          code: string
          flags: number
          game_format: string
          hero_position: string
          owner_id: string
          pot_type: string
          severity: string
          street: string
        }
        Insert: {
          analysis_version: string
          code: string
          flags: number
          game_format: string
          hero_position: string
          owner_id: string
          pot_type: string
          severity: string
          street: string
        }
        Update: {
          analysis_version?: string
          code?: string
          flags?: number
          game_format?: string
          hero_position?: string
          owner_id?: string
          pot_type?: string
          severity?: string
          street?: string
        }
        Relationships: []
      }
      analysis_overview_hands: {
        Row: {
          analysis_version: string
          approximations: string[]
          flagged: boolean
          game_format: string
          grade: string
          hands: number
          hero_position: string
          owner_id: string
          pot_type: string
          reason: string
          status: string
        }
        Insert: {
          analysis_version: string
          approximations: string[]
          flagged: boolean
          game_format: string
          grade: string
          hands: number
          hero_position: string
          owner_id: string
          pot_type: string
          reason: string
          status: string
        }
        Update: {
          analysis_version?: string
          approximations?: string[]
          flagged?: boolean
          game_format?: string
          grade?: string
          hands?: number
          hero_position?: string
          owner_id?: string
          pot_type?: string
          reason?: string
          status?: string
        }
        Relationships: []
      }
      analysis_overview_keys: {
        Row: {
          analysis_version: string
          game_format: string
          graded_hands: number
          hands: number
          hero_position: string
          key: string
          kind: string
          owner_id: string
          pot_type: string
        }
        Insert: {
          analysis_version: string
          game_format: string
          graded_hands: number
          hands: number
          hero_position: string
          key: string
          kind: string
          owner_id: string
          pot_type: string
        }
        Update: {
          analysis_version?: string
          game_format?: string
          graded_hands?: number
          hands?: number
          hero_position?: string
          key?: string
          kind?: string
          owner_id?: string
          pot_type?: string
        }
        Relationships: []
      }
      analysis_shares: {
        Row: {
          created_at: string
          hand_id: string
          owner_id: string
          shared: boolean
          updated_at: string
        }
        Insert: {
          created_at?: string
          hand_id: string
          owner_id: string
          shared?: boolean
          updated_at?: string
        }
        Update: {
          created_at?: string
          hand_id?: string
          owner_id?: string
          shared?: boolean
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "analysis_shares_hand_id_fkey"
            columns: ["hand_id"]
            isOneToOne: true
            referencedRelation: "hands"
            referencedColumns: ["id"]
          },
        ]
      }
      aof_fortune: {
        Row: {
          amount: number
          created_at: number
          currency: string
          deleted: boolean
          id: string
          note: string | null
          owner_id: string
          seq: number
          stake: string
          synced_at: string
          updated_at: number
          won_at: number
        }
        Insert: {
          amount: number
          created_at: number
          currency: string
          deleted?: boolean
          id: string
          note?: string | null
          owner_id: string
          seq?: number
          stake: string
          synced_at?: string
          updated_at: number
          won_at: number
        }
        Update: {
          amount?: number
          created_at?: number
          currency?: string
          deleted?: boolean
          id?: string
          note?: string | null
          owner_id?: string
          seq?: number
          stake?: string
          synced_at?: string
          updated_at?: number
          won_at?: number
        }
        Relationships: []
      }
      aof_hands: {
        Row: {
          big_blind: number | null
          created_at: string
          currency: string | null
          currency_minor_units: number | null
          hand_key: string
          max_seats: number | null
          origin: Database["public"]["Enums"]["hand_origin"]
          owner_id: string
          parser_version: string | null
          phf: Json | null
          played_at: string | null
          player_count: number | null
          schema_version: string
          seq: number
          site: string
          site_hand_id: string | null
          small_blind: number | null
          source_filename: string | null
          source_text: string | null
          standard_text: string | null
        }
        Insert: {
          big_blind?: number | null
          created_at?: string
          currency?: string | null
          currency_minor_units?: number | null
          hand_key: string
          max_seats?: number | null
          origin?: Database["public"]["Enums"]["hand_origin"]
          owner_id: string
          parser_version?: string | null
          phf?: Json | null
          played_at?: string | null
          player_count?: number | null
          schema_version?: string
          seq?: never
          site: string
          site_hand_id?: string | null
          small_blind?: number | null
          source_filename?: string | null
          source_text?: string | null
          standard_text?: string | null
        }
        Update: {
          big_blind?: number | null
          created_at?: string
          currency?: string | null
          currency_minor_units?: number | null
          hand_key?: string
          max_seats?: number | null
          origin?: Database["public"]["Enums"]["hand_origin"]
          owner_id?: string
          parser_version?: string | null
          phf?: Json | null
          played_at?: string | null
          player_count?: number | null
          schema_version?: string
          seq?: never
          site?: string
          site_hand_id?: string | null
          small_blind?: number | null
          source_filename?: string | null
          source_text?: string | null
          standard_text?: string | null
        }
        Relationships: []
      }
      aof_tables: {
        Row: {
          data: Json
          id: string
          kind: string
          label: string
          updated_at: string
        }
        Insert: {
          data: Json
          id: string
          kind: string
          label: string
          updated_at?: string
        }
        Update: {
          data?: Json
          id?: string
          kind?: string
          label?: string
          updated_at?: string
        }
        Relationships: []
      }
      billing_consents: {
        Row: {
          checkout_session_id: string | null
          consented_at: string
          id: string
          kinds: string[]
          locale: string
          owner_id: string | null
          period: string
          terms_sha256: string
          terms_version: string
          text_sha256: string
          text_version: string
        }
        Insert: {
          checkout_session_id?: string | null
          consented_at?: string
          id?: string
          kinds: string[]
          locale: string
          owner_id?: string | null
          period: string
          terms_sha256: string
          terms_version: string
          text_sha256: string
          text_version: string
        }
        Update: {
          checkout_session_id?: string | null
          consented_at?: string
          id?: string
          kinds?: string[]
          locale?: string
          owner_id?: string | null
          period?: string
          terms_sha256?: string
          terms_version?: string
          text_sha256?: string
          text_version?: string
        }
        Relationships: [
          {
            foreignKeyName: "billing_consents_owner_id_fkey"
            columns: ["owner_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "billing_consents_owner_id_fkey"
            columns: ["owner_id"]
            isOneToOne: false
            referencedRelation: "profiles_public"
            referencedColumns: ["id"]
          },
        ]
      }
      billing_events: {
        Row: {
          event_created: string
          id: string
          outcome: string
          owner_id: string | null
          received_at: string
          type: string
        }
        Insert: {
          event_created: string
          id: string
          outcome: string
          owner_id?: string | null
          received_at?: string
          type: string
        }
        Update: {
          event_created?: string
          id?: string
          outcome?: string
          owner_id?: string | null
          received_at?: string
          type?: string
        }
        Relationships: [
          {
            foreignKeyName: "billing_events_owner_id_fkey"
            columns: ["owner_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "billing_events_owner_id_fkey"
            columns: ["owner_id"]
            isOneToOne: false
            referencedRelation: "profiles_public"
            referencedColumns: ["id"]
          },
        ]
      }
      billing_settings: {
        Row: {
          enforcement_enabled: boolean
          id: boolean
          offline_grace_days: number
          payment_grace_days: number
          updated_at: string
        }
        Insert: {
          enforcement_enabled?: boolean
          id?: boolean
          offline_grace_days?: number
          payment_grace_days?: number
          updated_at?: string
        }
        Update: {
          enforcement_enabled?: boolean
          id?: boolean
          offline_grace_days?: number
          payment_grace_days?: number
          updated_at?: string
        }
        Relationships: []
      }
      board_moderators: {
        Row: {
          board_id: string
          granted_at: string
          granted_by: string | null
          user_id: string
        }
        Insert: {
          board_id: string
          granted_at?: string
          granted_by?: string | null
          user_id: string
        }
        Update: {
          board_id?: string
          granted_at?: string
          granted_by?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "board_moderators_board_fk"
            columns: ["board_id"]
            isOneToOne: false
            referencedRelation: "boards"
            referencedColumns: ["id"]
          },
        ]
      }
      boards: {
        Row: {
          created_at: string
          description: string | null
          id: string
          is_locked: boolean
          name: string
          slug: string
          sort_order: number
        }
        Insert: {
          created_at?: string
          description?: string | null
          id?: string
          is_locked?: boolean
          name: string
          slug: string
          sort_order?: number
        }
        Update: {
          created_at?: string
          description?: string | null
          id?: string
          is_locked?: boolean
          name?: string
          slug?: string
          sort_order?: number
        }
        Relationships: []
      }
      comment_votes: {
        Row: {
          comment_id: string
          created_at: string
          user_id: string
          value: number
          weight: number
        }
        Insert: {
          comment_id: string
          created_at?: string
          user_id: string
          value: number
          weight: number
        }
        Update: {
          comment_id?: string
          created_at?: string
          user_id?: string
          value?: number
          weight?: number
        }
        Relationships: [
          {
            foreignKeyName: "comment_votes_comment_id_fkey"
            columns: ["comment_id"]
            isOneToOne: false
            referencedRelation: "comments"
            referencedColumns: ["id"]
          },
        ]
      }
      comments: {
        Row: {
          anchor_action_index: number | null
          anchor_seat: number | null
          anchor_street: string | null
          author_id: string | null
          best_rank: number | null
          body: string | null
          body_fingerprint: string | null
          created_at: string
          deleted_at: string | null
          depth: number | null
          downvotes: number
          edited_at: string | null
          id: string
          lang: unknown
          parent_id: string | null
          path: string
          post_id: string
          score: number
          search_tsv: unknown
          seq: number
          status: string
          upvotes: number
        }
        Insert: {
          anchor_action_index?: number | null
          anchor_seat?: number | null
          anchor_street?: string | null
          author_id?: string | null
          best_rank?: number | null
          body?: string | null
          body_fingerprint?: string | null
          created_at?: string
          deleted_at?: string | null
          depth?: number | null
          downvotes?: number
          edited_at?: string | null
          id?: string
          lang?: unknown
          parent_id?: string | null
          path: string
          post_id: string
          score?: number
          search_tsv?: unknown
          seq: number
          status?: string
          upvotes?: number
        }
        Update: {
          anchor_action_index?: number | null
          anchor_seat?: number | null
          anchor_street?: string | null
          author_id?: string | null
          best_rank?: number | null
          body?: string | null
          body_fingerprint?: string | null
          created_at?: string
          deleted_at?: string | null
          depth?: number | null
          downvotes?: number
          edited_at?: string | null
          id?: string
          lang?: unknown
          parent_id?: string | null
          path?: string
          post_id?: string
          score?: number
          search_tsv?: unknown
          seq?: number
          status?: string
          upvotes?: number
        }
        Relationships: [
          {
            foreignKeyName: "comments_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "comments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "comments_post_id_fkey"
            columns: ["post_id"]
            isOneToOne: false
            referencedRelation: "posts"
            referencedColumns: ["id"]
          },
        ]
      }
      content_revisions: {
        Row: {
          body: string | null
          comment_id: string | null
          created_at: string
          edited_by: string | null
          id: number
          post_id: string
          target_type: string
          title: string | null
        }
        Insert: {
          body?: string | null
          comment_id?: string | null
          created_at?: string
          edited_by?: string | null
          id?: never
          post_id: string
          target_type: string
          title?: string | null
        }
        Update: {
          body?: string | null
          comment_id?: string | null
          created_at?: string
          edited_by?: string | null
          id?: never
          post_id?: string
          target_type?: string
          title?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "content_revisions_comment_id_fkey"
            columns: ["comment_id"]
            isOneToOne: false
            referencedRelation: "comments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "content_revisions_post_id_fkey"
            columns: ["post_id"]
            isOneToOne: false
            referencedRelation: "posts"
            referencedColumns: ["id"]
          },
        ]
      }
      decision_analysis: {
        Row: {
          action: string
          action_index: number
          analysis_version: string
          approximations: string[]
          chosen: number | null
          created_at: string
          ev_loss_bb: number | null
          ev_loss_pot: number | null
          facing_bet: boolean
          facts: Json
          flags: Json
          freq_diff: number | null
          grade: string | null
          hand_id: string
          mdf: number | null
          node: string
          options: Json
          ord: number
          owner_id: string
          pot_bb: number | null
          pot_odds: number | null
          reason: string | null
          scenario: string
          score: number | null
          source: string
          status: string
          street: string
          worst_flag: string | null
        }
        Insert: {
          action: string
          action_index: number
          analysis_version: string
          approximations?: string[]
          chosen?: number | null
          created_at?: string
          ev_loss_bb?: number | null
          ev_loss_pot?: number | null
          facing_bet?: boolean
          facts?: Json
          flags?: Json
          freq_diff?: number | null
          grade?: string | null
          hand_id: string
          mdf?: number | null
          node: string
          options?: Json
          ord: number
          owner_id: string
          pot_bb?: number | null
          pot_odds?: number | null
          reason?: string | null
          scenario: string
          score?: number | null
          source: string
          status: string
          street: string
          worst_flag?: string | null
        }
        Update: {
          action?: string
          action_index?: number
          analysis_version?: string
          approximations?: string[]
          chosen?: number | null
          created_at?: string
          ev_loss_bb?: number | null
          ev_loss_pot?: number | null
          facing_bet?: boolean
          facts?: Json
          flags?: Json
          freq_diff?: number | null
          grade?: string | null
          hand_id?: string
          mdf?: number | null
          node?: string
          options?: Json
          ord?: number
          owner_id?: string
          pot_bb?: number | null
          pot_odds?: number | null
          reason?: string | null
          scenario?: string
          score?: number | null
          source?: string
          status?: string
          street?: string
          worst_flag?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "decision_analysis_hand_id_analysis_version_fkey"
            columns: ["hand_id", "analysis_version"]
            isOneToOne: false
            referencedRelation: "hand_analysis"
            referencedColumns: ["hand_id", "analysis_version"]
          },
        ]
      }
      derive_failures: {
        Row: {
          error: string | null
          failed_at: string
          hand_id: string
          owner_id: string
          reason: string
          tries: number
        }
        Insert: {
          error?: string | null
          failed_at?: string
          hand_id: string
          owner_id: string
          reason: string
          tries?: number
        }
        Update: {
          error?: string | null
          failed_at?: string
          hand_id?: string
          owner_id?: string
          reason?: string
          tries?: number
        }
        Relationships: [
          {
            foreignKeyName: "derive_failures_hand_id_fkey"
            columns: ["hand_id"]
            isOneToOne: true
            referencedRelation: "hands"
            referencedColumns: ["id"]
          },
        ]
      }
      derive_options: {
        Row: {
          owner_id: string
          updated_at: string
          villains: boolean
        }
        Insert: {
          owner_id: string
          updated_at?: string
          villains?: boolean
        }
        Update: {
          owner_id?: string
          updated_at?: string
          villains?: boolean
        }
        Relationships: []
      }
      derive_pending_counts: {
        Row: {
          owner_id: string
          pending: number
        }
        Insert: {
          owner_id: string
          pending?: number
        }
        Update: {
          owner_id?: string
          pending?: number
        }
        Relationships: []
      }
      derive_queue: {
        Row: {
          claimed_at: string | null
          enqueued_at: string
          hand_id: string
          last_error: string | null
          owner_id: string
          priority: number
          reason: string
          tries: number
        }
        Insert: {
          claimed_at?: string | null
          enqueued_at?: string
          hand_id: string
          last_error?: string | null
          owner_id: string
          priority?: number
          reason: string
          tries?: number
        }
        Update: {
          claimed_at?: string | null
          enqueued_at?: string
          hand_id?: string
          last_error?: string | null
          owner_id?: string
          priority?: number
          reason?: string
          tries?: number
        }
        Relationships: [
          {
            foreignKeyName: "derive_queue_hand_id_fkey"
            columns: ["hand_id"]
            isOneToOne: true
            referencedRelation: "hands"
            referencedColumns: ["id"]
          },
        ]
      }
      drill_items: {
        Row: {
          action_index: number
          analysis_version: string
          created_at: string
          due_at: string
          ease: number
          hand_id: string
          id: string
          interval_days: number
          lapses: number
          last_grade: string | null
          last_reviewed_at: string | null
          ord: number
          owner_id: string
          reps: number
          reviews: number
          source_ev_loss_bb: number
          source_grade: string
          spot_key: string
          street: string
        }
        Insert: {
          action_index: number
          analysis_version: string
          created_at?: string
          due_at?: string
          ease?: number
          hand_id: string
          id?: string
          interval_days?: number
          lapses?: number
          last_grade?: string | null
          last_reviewed_at?: string | null
          ord: number
          owner_id: string
          reps?: number
          reviews?: number
          source_ev_loss_bb?: number
          source_grade: string
          spot_key: string
          street: string
        }
        Update: {
          action_index?: number
          analysis_version?: string
          created_at?: string
          due_at?: string
          ease?: number
          hand_id?: string
          id?: string
          interval_days?: number
          lapses?: number
          last_grade?: string | null
          last_reviewed_at?: string | null
          ord?: number
          owner_id?: string
          reps?: number
          reviews?: number
          source_ev_loss_bb?: number
          source_grade?: string
          spot_key?: string
          street?: string
        }
        Relationships: [
          {
            foreignKeyName: "drill_items_hand_id_fkey"
            columns: ["hand_id"]
            isOneToOne: false
            referencedRelation: "hands"
            referencedColumns: ["id"]
          },
        ]
      }
      drill_reviews: {
        Row: {
          chosen: number
          due_at: string
          ease: number
          ev_loss_bb: number
          grade: string
          id: number
          interval_days: number
          item_id: string
          owner_id: string
          quality: number
          reviewed_at: string
        }
        Insert: {
          chosen: number
          due_at: string
          ease: number
          ev_loss_bb: number
          grade: string
          id?: never
          interval_days: number
          item_id: string
          owner_id: string
          quality: number
          reviewed_at?: string
        }
        Update: {
          chosen?: number
          due_at?: string
          ease?: number
          ev_loss_bb?: number
          grade?: string
          id?: never
          interval_days?: number
          item_id?: string
          owner_id?: string
          quality?: number
          reviewed_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "drill_reviews_item_id_fkey"
            columns: ["item_id"]
            isOneToOne: false
            referencedRelation: "drill_items"
            referencedColumns: ["id"]
          },
        ]
      }
      entitlement_gates: {
        Row: {
          feature: string
          function_sig: string
          note: string | null
        }
        Insert: {
          feature: string
          function_sig: string
          note?: string | null
        }
        Update: {
          feature?: string
          function_sig?: string
          note?: string | null
        }
        Relationships: []
      }
      feedback: {
        Row: {
          app_version: string | null
          client_hash: string | null
          created_at: string
          email: string | null
          id: string
          images: string[]
          kind: string
          locale: string | null
          message: string
          page: string | null
          platform: string | null
          source: string
          status: string
          user_id: string | null
        }
        Insert: {
          app_version?: string | null
          client_hash?: string | null
          created_at?: string
          email?: string | null
          id?: string
          images?: string[]
          kind: string
          locale?: string | null
          message: string
          page?: string | null
          platform?: string | null
          source: string
          status?: string
          user_id?: string | null
        }
        Update: {
          app_version?: string | null
          client_hash?: string | null
          created_at?: string
          email?: string | null
          id?: string
          images?: string[]
          kind?: string
          locale?: string | null
          message?: string
          page?: string | null
          platform?: string | null
          source?: string
          status?: string
          user_id?: string | null
        }
        Relationships: []
      }
      fx_rate_requests: {
        Row: {
          asked_at: string
          currency: string
          request_id: number
        }
        Insert: {
          asked_at?: string
          currency: string
          request_id: number
        }
        Update: {
          asked_at?: string
          currency?: string
          request_id?: number
        }
        Relationships: []
      }
      fx_rates: {
        Row: {
          currency: string
          day: string
          per_eur_micro: number
        }
        Insert: {
          currency: string
          day: string
          per_eur_micro: number
        }
        Update: {
          currency?: string
          day?: string
          per_eur_micro?: number
        }
        Relationships: []
      }
      hand_analysis: {
        Row: {
          analysed: number
          analysis_version: string
          approximations: string[]
          created_at: string
          decisions: number
          ev_loss_bb: number | null
          ev_loss_pot: number | null
          flag_count: number
          grade: string | null
          hand_id: string
          hero_seat: number | null
          owner_id: string
          pot_type: string | null
          reason: string | null
          score: number | null
          status: string
          worst_flag: string | null
        }
        Insert: {
          analysed?: number
          analysis_version: string
          approximations?: string[]
          created_at?: string
          decisions?: number
          ev_loss_bb?: number | null
          ev_loss_pot?: number | null
          flag_count?: number
          grade?: string | null
          hand_id: string
          hero_seat?: number | null
          owner_id: string
          pot_type?: string | null
          reason?: string | null
          score?: number | null
          status: string
          worst_flag?: string | null
        }
        Update: {
          analysed?: number
          analysis_version?: string
          approximations?: string[]
          created_at?: string
          decisions?: number
          ev_loss_bb?: number | null
          ev_loss_pot?: number | null
          flag_count?: number
          grade?: string | null
          hand_id?: string
          hero_seat?: number | null
          owner_id?: string
          pot_type?: string | null
          reason?: string | null
          score?: number | null
          status?: string
          worst_flag?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "hand_analysis_hand_id_fkey"
            columns: ["hand_id"]
            isOneToOne: false
            referencedRelation: "hands"
            referencedColumns: ["id"]
          },
        ]
      }
      hand_arrivals: {
        Row: {
          arrived_at: string
          hands: number
          id: string
          origin: Database["public"]["Enums"]["hand_origin"]
          owner_id: string
          seq: number
        }
        Insert: {
          arrived_at?: string
          hands: number
          id?: string
          origin: Database["public"]["Enums"]["hand_origin"]
          owner_id: string
          seq?: number
        }
        Update: {
          arrived_at?: string
          hands?: number
          id?: string
          origin?: Database["public"]["Enums"]["hand_origin"]
          owner_id?: string
          seq?: number
        }
        Relationships: []
      }
      hand_daily_counts: {
        Row: {
          day: string
          hands: number
          owner_id: string
        }
        Insert: {
          day: string
          hands?: number
          owner_id: string
        }
        Update: {
          day?: string
          hands?: number
          owner_id?: string
        }
        Relationships: []
      }
      hand_facts: {
        Row: {
          bounty: boolean
          buy_in_cents: number | null
          created_at: string
          eff_stack_tenths: number | null
          facts_version: string
          flop_bet_pct: number | null
          flop_draws: number
          flop_kicker: number | null
          flop_made: number | null
          hand_id: string
          hand_key: string
          hero_bluff: number
          hero_ip: boolean | null
          line_sizes: number | null
          open_tenths: number | null
          owner_id: string
          players_flop: number
          river_bet_pct: number | null
          river_kicker: number | null
          river_made: number | null
          tour_level: number | null
          turn_bet_pct: number | null
          turn_draws: number
          turn_kicker: number | null
          turn_made: number | null
          vs_bluff: number
          vs_players: string[]
          vs_positions: string
          vs_seats: string
        }
        Insert: {
          bounty?: boolean
          buy_in_cents?: number | null
          created_at?: string
          eff_stack_tenths?: number | null
          facts_version: string
          flop_bet_pct?: number | null
          flop_draws?: number
          flop_kicker?: number | null
          flop_made?: number | null
          hand_id: string
          hand_key: string
          hero_bluff?: number
          hero_ip?: boolean | null
          line_sizes?: number | null
          open_tenths?: number | null
          owner_id: string
          players_flop?: number
          river_bet_pct?: number | null
          river_kicker?: number | null
          river_made?: number | null
          tour_level?: number | null
          turn_bet_pct?: number | null
          turn_draws?: number
          turn_kicker?: number | null
          turn_made?: number | null
          vs_bluff?: number
          vs_players?: string[]
          vs_positions?: string
          vs_seats?: string
        }
        Update: {
          bounty?: boolean
          buy_in_cents?: number | null
          created_at?: string
          eff_stack_tenths?: number | null
          facts_version?: string
          flop_bet_pct?: number | null
          flop_draws?: number
          flop_kicker?: number | null
          flop_made?: number | null
          hand_id?: string
          hand_key?: string
          hero_bluff?: number
          hero_ip?: boolean | null
          line_sizes?: number | null
          open_tenths?: number | null
          owner_id?: string
          players_flop?: number
          river_bet_pct?: number | null
          river_kicker?: number | null
          river_made?: number | null
          tour_level?: number | null
          turn_bet_pct?: number | null
          turn_draws?: number
          turn_kicker?: number | null
          turn_made?: number | null
          vs_bluff?: number
          vs_players?: string[]
          vs_positions?: string
          vs_seats?: string
        }
        Relationships: [
          {
            foreignKeyName: "hand_facts_hand_id_fkey"
            columns: ["hand_id"]
            isOneToOne: false
            referencedRelation: "hands"
            referencedColumns: ["id"]
          },
        ]
      }
      hand_notes: {
        Row: {
          deleted: boolean
          hand_key: string
          note: string | null
          owner_id: string
          seq: number
          synced_at: string
          updated_at: number
        }
        Insert: {
          deleted?: boolean
          hand_key: string
          note?: string | null
          owner_id: string
          seq?: number
          synced_at?: string
          updated_at: number
        }
        Update: {
          deleted?: boolean
          hand_key?: string
          note?: string | null
          owner_id?: string
          seq?: number
          synced_at?: string
          updated_at?: number
        }
        Relationships: []
      }
      hand_sources: {
        Row: {
          created_at: string
          device_id: string | null
          device_name: string | null
          hands_duplicate: number
          hands_inserted: number
          hands_received: number
          hands_rejected: number
          id: string
          kind: Database["public"]["Enums"]["hand_source_kind"]
          label: string | null
          last_ingest_at: string | null
          last_rejection: string | null
          local_id: string | null
          owner_id: string
          site: string | null
          updated_at: string
        }
        Insert: {
          created_at?: string
          device_id?: string | null
          device_name?: string | null
          hands_duplicate?: number
          hands_inserted?: number
          hands_received?: number
          hands_rejected?: number
          id?: string
          kind: Database["public"]["Enums"]["hand_source_kind"]
          label?: string | null
          last_ingest_at?: string | null
          last_rejection?: string | null
          local_id?: string | null
          owner_id: string
          site?: string | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          device_id?: string | null
          device_name?: string | null
          hands_duplicate?: number
          hands_inserted?: number
          hands_received?: number
          hands_rejected?: number
          id?: string
          kind?: Database["public"]["Enums"]["hand_source_kind"]
          label?: string | null
          last_ingest_at?: string | null
          last_rejection?: string | null
          local_id?: string | null
          owner_id?: string
          site?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      hand_stats: {
        Row: {
          bet_flop: number
          bet_river: number
          bet_turn: number
          big_blind: number | null
          call_cbet_flop: number
          call_cbet_river: number
          call_cbet_turn: number
          call_flop: number
          call_four_bet: number
          call_river: number
          call_steal: number
          call_three_bet: number
          call_turn: number
          cashed_out: number
          cashout_risk: number
          cbet_flop: number
          cbet_flop_opp: number
          cbet_river: number
          cbet_river_opp: number
          cbet_turn: number
          cbet_turn_opp: number
          check_flop: number
          check_raise_flop: number
          check_raise_flop_opp: number
          check_raise_river: number
          check_raise_river_opp: number
          check_raise_turn: number
          check_raise_turn_opp: number
          check_river: number
          check_turn: number
          cold_call: number
          cold_call_opp: number
          contributed: number
          created_at: string
          currency: string
          currency_minor_units: number
          donk_flop: number
          donk_flop_opp: number
          donk_river: number
          donk_river_opp: number
          donk_turn: number
          donk_turn_opp: number
          fast_fold: string | null
          fees: number | null
          five_bet: number
          five_bet_opp: number
          flop_seen: number
          fold_flop: number
          fold_river: number
          fold_to_cbet_flop: number
          fold_to_cbet_flop_opp: number
          fold_to_cbet_river: number
          fold_to_cbet_river_opp: number
          fold_to_cbet_turn: number
          fold_to_cbet_turn_opp: number
          fold_to_four_bet: number
          fold_to_four_bet_opp: number
          fold_to_steal: number
          fold_to_steal_opp: number
          fold_to_three_bet: number
          fold_to_three_bet_opp: number
          fold_turn: number
          four_bet: number
          four_bet_opp: number
          game_format: Database["public"]["Enums"]["game_format"]
          hand_class: string | null
          hand_id: string
          hand_key: string
          hands: number
          has_cashout: boolean
          has_straddle: boolean
          hole_cards: string[]
          house_into_pot: number | null
          is_big_blind_ante: boolean
          is_bomb_pot: boolean
          is_hero: boolean
          is_run_it_twice: boolean
          is_walk: boolean
          iso: number
          iso_opp: number
          limit_type: string | null
          limp: number
          limp_opp: number
          max_seats: number | null
          net: number
          net_bb_milli: number
          out_of_pot: number
          owner_id: string
          pfr: number
          pfr_opp: number
          played_at: string | null
          player: string
          player_count: number | null
          position: string | null
          pot_type: string | null
          raise_cbet_flop: number
          raise_cbet_river: number
          raise_cbet_turn: number
          raise_flop: number
          raise_river: number
          raise_turn: number
          raise_vs_four_bet: number
          raise_vs_three_bet: number
          rake_paid: number
          rfi: number
          rfi_opp: number
          river_seen: number
          seat: number
          site_anonymization: Database["public"]["Enums"]["site_anonymization"]
          site_hand_id: string | null
          site_id: string
          small_blind: number | null
          squeeze: number
          squeeze_opp: number
          starting_stack: number | null
          starting_stack_bb_tenths: number | null
          stats_version: string
          steal: number
          steal_opp: number
          street_reached: string | null
          table_name: string | null
          three_bet: number
          three_bet_opp: number
          three_bet_vs_steal: number
          total_pot: number | null
          tournament_id: string | null
          turn_seen: number
          variant: string | null
          vpip: number
          vpip_opp: number
          won: number
          wsd: number
          wsd_opp: number
          wtsd: number
          wtsd_opp: number
          wwsf: number
          wwsf_opp: number
        }
        Insert: {
          bet_flop?: number
          bet_river?: number
          bet_turn?: number
          big_blind?: number | null
          call_cbet_flop?: number
          call_cbet_river?: number
          call_cbet_turn?: number
          call_flop?: number
          call_four_bet?: number
          call_river?: number
          call_steal?: number
          call_three_bet?: number
          call_turn?: number
          cashed_out?: number
          cashout_risk?: number
          cbet_flop?: number
          cbet_flop_opp?: number
          cbet_river?: number
          cbet_river_opp?: number
          cbet_turn?: number
          cbet_turn_opp?: number
          check_flop?: number
          check_raise_flop?: number
          check_raise_flop_opp?: number
          check_raise_river?: number
          check_raise_river_opp?: number
          check_raise_turn?: number
          check_raise_turn_opp?: number
          check_river?: number
          check_turn?: number
          cold_call?: number
          cold_call_opp?: number
          contributed?: number
          created_at?: string
          currency?: string
          currency_minor_units?: number
          donk_flop?: number
          donk_flop_opp?: number
          donk_river?: number
          donk_river_opp?: number
          donk_turn?: number
          donk_turn_opp?: number
          fast_fold?: string | null
          fees?: number | null
          five_bet?: number
          five_bet_opp?: number
          flop_seen?: number
          fold_flop?: number
          fold_river?: number
          fold_to_cbet_flop?: number
          fold_to_cbet_flop_opp?: number
          fold_to_cbet_river?: number
          fold_to_cbet_river_opp?: number
          fold_to_cbet_turn?: number
          fold_to_cbet_turn_opp?: number
          fold_to_four_bet?: number
          fold_to_four_bet_opp?: number
          fold_to_steal?: number
          fold_to_steal_opp?: number
          fold_to_three_bet?: number
          fold_to_three_bet_opp?: number
          fold_turn?: number
          four_bet?: number
          four_bet_opp?: number
          game_format?: Database["public"]["Enums"]["game_format"]
          hand_class?: string | null
          hand_id: string
          hand_key: string
          hands?: number
          has_cashout?: boolean
          has_straddle?: boolean
          hole_cards?: string[]
          house_into_pot?: number | null
          is_big_blind_ante?: boolean
          is_bomb_pot?: boolean
          is_hero?: boolean
          is_run_it_twice?: boolean
          is_walk?: boolean
          iso?: number
          iso_opp?: number
          limit_type?: string | null
          limp?: number
          limp_opp?: number
          max_seats?: number | null
          net?: number
          net_bb_milli?: number
          out_of_pot?: number
          owner_id: string
          pfr?: number
          pfr_opp?: number
          played_at?: string | null
          player?: string
          player_count?: number | null
          position?: string | null
          pot_type?: string | null
          raise_cbet_flop?: number
          raise_cbet_river?: number
          raise_cbet_turn?: number
          raise_flop?: number
          raise_river?: number
          raise_turn?: number
          raise_vs_four_bet?: number
          raise_vs_three_bet?: number
          rake_paid?: number
          rfi?: number
          rfi_opp?: number
          river_seen?: number
          seat: number
          site_anonymization?: Database["public"]["Enums"]["site_anonymization"]
          site_hand_id?: string | null
          site_id: string
          small_blind?: number | null
          squeeze?: number
          squeeze_opp?: number
          starting_stack?: number | null
          starting_stack_bb_tenths?: number | null
          stats_version?: string
          steal?: number
          steal_opp?: number
          street_reached?: string | null
          table_name?: string | null
          three_bet?: number
          three_bet_opp?: number
          three_bet_vs_steal?: number
          total_pot?: number | null
          tournament_id?: string | null
          turn_seen?: number
          variant?: string | null
          vpip?: number
          vpip_opp?: number
          won?: number
          wsd?: number
          wsd_opp?: number
          wtsd?: number
          wtsd_opp?: number
          wwsf?: number
          wwsf_opp?: number
        }
        Update: {
          bet_flop?: number
          bet_river?: number
          bet_turn?: number
          big_blind?: number | null
          call_cbet_flop?: number
          call_cbet_river?: number
          call_cbet_turn?: number
          call_flop?: number
          call_four_bet?: number
          call_river?: number
          call_steal?: number
          call_three_bet?: number
          call_turn?: number
          cashed_out?: number
          cashout_risk?: number
          cbet_flop?: number
          cbet_flop_opp?: number
          cbet_river?: number
          cbet_river_opp?: number
          cbet_turn?: number
          cbet_turn_opp?: number
          check_flop?: number
          check_raise_flop?: number
          check_raise_flop_opp?: number
          check_raise_river?: number
          check_raise_river_opp?: number
          check_raise_turn?: number
          check_raise_turn_opp?: number
          check_river?: number
          check_turn?: number
          cold_call?: number
          cold_call_opp?: number
          contributed?: number
          created_at?: string
          currency?: string
          currency_minor_units?: number
          donk_flop?: number
          donk_flop_opp?: number
          donk_river?: number
          donk_river_opp?: number
          donk_turn?: number
          donk_turn_opp?: number
          fast_fold?: string | null
          fees?: number | null
          five_bet?: number
          five_bet_opp?: number
          flop_seen?: number
          fold_flop?: number
          fold_river?: number
          fold_to_cbet_flop?: number
          fold_to_cbet_flop_opp?: number
          fold_to_cbet_river?: number
          fold_to_cbet_river_opp?: number
          fold_to_cbet_turn?: number
          fold_to_cbet_turn_opp?: number
          fold_to_four_bet?: number
          fold_to_four_bet_opp?: number
          fold_to_steal?: number
          fold_to_steal_opp?: number
          fold_to_three_bet?: number
          fold_to_three_bet_opp?: number
          fold_turn?: number
          four_bet?: number
          four_bet_opp?: number
          game_format?: Database["public"]["Enums"]["game_format"]
          hand_class?: string | null
          hand_id?: string
          hand_key?: string
          hands?: number
          has_cashout?: boolean
          has_straddle?: boolean
          hole_cards?: string[]
          house_into_pot?: number | null
          is_big_blind_ante?: boolean
          is_bomb_pot?: boolean
          is_hero?: boolean
          is_run_it_twice?: boolean
          is_walk?: boolean
          iso?: number
          iso_opp?: number
          limit_type?: string | null
          limp?: number
          limp_opp?: number
          max_seats?: number | null
          net?: number
          net_bb_milli?: number
          out_of_pot?: number
          owner_id?: string
          pfr?: number
          pfr_opp?: number
          played_at?: string | null
          player?: string
          player_count?: number | null
          position?: string | null
          pot_type?: string | null
          raise_cbet_flop?: number
          raise_cbet_river?: number
          raise_cbet_turn?: number
          raise_flop?: number
          raise_river?: number
          raise_turn?: number
          raise_vs_four_bet?: number
          raise_vs_three_bet?: number
          rake_paid?: number
          rfi?: number
          rfi_opp?: number
          river_seen?: number
          seat?: number
          site_anonymization?: Database["public"]["Enums"]["site_anonymization"]
          site_hand_id?: string | null
          site_id?: string
          small_blind?: number | null
          squeeze?: number
          squeeze_opp?: number
          starting_stack?: number | null
          starting_stack_bb_tenths?: number | null
          stats_version?: string
          steal?: number
          steal_opp?: number
          street_reached?: string | null
          table_name?: string | null
          three_bet?: number
          three_bet_opp?: number
          three_bet_vs_steal?: number
          total_pot?: number | null
          tournament_id?: string | null
          turn_seen?: number
          variant?: string | null
          vpip?: number
          vpip_opp?: number
          won?: number
          wsd?: number
          wsd_opp?: number
          wtsd?: number
          wtsd_opp?: number
          wwsf?: number
          wwsf_opp?: number
        }
        Relationships: [
          {
            foreignKeyName: "hand_stats_hand_id_fkey"
            columns: ["hand_id"]
            isOneToOne: false
            referencedRelation: "hands"
            referencedColumns: ["id"]
          },
        ]
      }
      hand_stats_ev: {
        Row: {
          applicable: boolean
          created_at: string
          ev_net: number
          ev_net_bb_milli: number
          ev_version: string
          hand_id: string
          hand_key: string
          owner_id: string
          seat: number
        }
        Insert: {
          applicable: boolean
          created_at?: string
          ev_net: number
          ev_net_bb_milli: number
          ev_version: string
          hand_id: string
          hand_key: string
          owner_id: string
          seat: number
        }
        Update: {
          applicable?: boolean
          created_at?: string
          ev_net?: number
          ev_net_bb_milli?: number
          ev_version?: string
          hand_id?: string
          hand_key?: string
          owner_id?: string
          seat?: number
        }
        Relationships: [
          {
            foreignKeyName: "hand_stats_ev_hand_id_fkey"
            columns: ["hand_id"]
            isOneToOne: false
            referencedRelation: "hands"
            referencedColumns: ["id"]
          },
        ]
      }
      hand_tags: {
        Row: {
          deleted: boolean
          hand_key: string
          owner_id: string
          seq: number
          synced_at: string
          tag: string
          updated_at: number
        }
        Insert: {
          deleted?: boolean
          hand_key: string
          owner_id: string
          seq?: number
          synced_at?: string
          tag: string
          updated_at: number
        }
        Update: {
          deleted?: boolean
          hand_key?: string
          owner_id?: string
          seq?: number
          synced_at?: string
          tag?: string
          updated_at?: number
        }
        Relationships: []
      }
      hand_tombstones: {
        Row: {
          all_before: string | null
          deleted_at: string
          hand_id: string | null
          hand_key: string | null
          owner_id: string
          seq: number
        }
        Insert: {
          all_before?: string | null
          deleted_at?: string
          hand_id?: string | null
          hand_key?: string | null
          owner_id: string
          seq?: never
        }
        Update: {
          all_before?: string | null
          deleted_at?: string
          hand_id?: string | null
          hand_key?: string | null
          owner_id?: string
          seq?: never
        }
        Relationships: []
      }
      hand_wipes: {
        Row: {
          before: string
          owner_id: string
          rebuild: boolean
          started_at: string
        }
        Insert: {
          before: string
          owner_id: string
          rebuild?: boolean
          started_at?: string
        }
        Update: {
          before?: string
          owner_id?: string
          rebuild?: boolean
          started_at?: string
        }
        Relationships: []
      }
      hands: {
        Row: {
          ante: number | null
          big_blind: number | null
          board_cards: string[]
          created_at: string
          currency: string
          currency_minor_units: number
          currency_symbol: string | null
          fast_fold: string | null
          field_key: string | null
          game_format: Database["public"]["Enums"]["game_format"]
          hand_key: string
          hero_cards: string[]
          hero_hand_class: string | null
          hero_name: string | null
          hero_position: string | null
          hero_profit: number | null
          hero_seat: number | null
          id: string
          limit_type: string | null
          max_seats: number | null
          origin: Database["public"]["Enums"]["hand_origin"]
          owner_id: string
          parser_version: string | null
          phf: Json | null
          played_at: string | null
          player_count: number | null
          player_names: string[]
          player_positions: string[]
          rake: number | null
          schema_version: string
          showdown_positions: string[]
          site: string
          site_anonymization: Database["public"]["Enums"]["site_anonymization"]
          site_hand_id: string | null
          small_blind: number | null
          source_filename: string | null
          source_text: string | null
          stakes_label: string | null
          standard_text: string | null
          street_reached: string | null
          table_name: string | null
          table_set: string | null
          total_pot: number | null
          tournament_id: string | null
          variant: string | null
          went_to_showdown: boolean
          winner_positions: string[]
          winners: string[]
        }
        Insert: {
          ante?: number | null
          big_blind?: number | null
          board_cards?: string[]
          created_at?: string
          currency?: string
          currency_minor_units?: number
          currency_symbol?: string | null
          fast_fold?: string | null
          field_key?: string | null
          game_format?: Database["public"]["Enums"]["game_format"]
          hand_key: string
          hero_cards?: string[]
          hero_hand_class?: string | null
          hero_name?: string | null
          hero_position?: string | null
          hero_profit?: number | null
          hero_seat?: number | null
          id?: string
          limit_type?: string | null
          max_seats?: number | null
          origin?: Database["public"]["Enums"]["hand_origin"]
          owner_id: string
          parser_version?: string | null
          phf?: Json | null
          played_at?: string | null
          player_count?: number | null
          player_names?: string[]
          player_positions?: string[]
          rake?: number | null
          schema_version?: string
          showdown_positions?: string[]
          site: string
          site_anonymization?: Database["public"]["Enums"]["site_anonymization"]
          site_hand_id?: string | null
          small_blind?: number | null
          source_filename?: string | null
          source_text?: string | null
          stakes_label?: string | null
          standard_text?: string | null
          street_reached?: string | null
          table_name?: string | null
          table_set?: string | null
          total_pot?: number | null
          tournament_id?: string | null
          variant?: string | null
          went_to_showdown?: boolean
          winner_positions?: string[]
          winners?: string[]
        }
        Update: {
          ante?: number | null
          big_blind?: number | null
          board_cards?: string[]
          created_at?: string
          currency?: string
          currency_minor_units?: number
          currency_symbol?: string | null
          fast_fold?: string | null
          field_key?: string | null
          game_format?: Database["public"]["Enums"]["game_format"]
          hand_key?: string
          hero_cards?: string[]
          hero_hand_class?: string | null
          hero_name?: string | null
          hero_position?: string | null
          hero_profit?: number | null
          hero_seat?: number | null
          id?: string
          limit_type?: string | null
          max_seats?: number | null
          origin?: Database["public"]["Enums"]["hand_origin"]
          owner_id?: string
          parser_version?: string | null
          phf?: Json | null
          played_at?: string | null
          player_count?: number | null
          player_names?: string[]
          player_positions?: string[]
          rake?: number | null
          schema_version?: string
          showdown_positions?: string[]
          site?: string
          site_anonymization?: Database["public"]["Enums"]["site_anonymization"]
          site_hand_id?: string | null
          small_blind?: number | null
          source_filename?: string | null
          source_text?: string | null
          stakes_label?: string | null
          standard_text?: string | null
          street_reached?: string | null
          table_name?: string | null
          table_set?: string | null
          total_pot?: number | null
          tournament_id?: string | null
          variant?: string | null
          went_to_showdown?: boolean
          winner_positions?: string[]
          winners?: string[]
        }
        Relationships: []
      }
      hero_opp_rollups: {
        Row: {
          day: string
          game_format: Database["public"]["Enums"]["game_format"]
          hands: number
          kind: number
          limit_type: string
          net_bb_milli: number
          opp_mix: string
          owner_id: string
          position: string
          site_id: string
          size: string
          stake: string
          stats_version: string
          variant: string
        }
        Insert: {
          day: string
          game_format: Database["public"]["Enums"]["game_format"]
          hands?: number
          kind: number
          limit_type: string
          net_bb_milli?: number
          opp_mix: string
          owner_id: string
          position: string
          site_id: string
          size: string
          stake: string
          stats_version: string
          variant: string
        }
        Update: {
          day?: string
          game_format?: Database["public"]["Enums"]["game_format"]
          hands?: number
          kind?: number
          limit_type?: string
          net_bb_milli?: number
          opp_mix?: string
          owner_id?: string
          position?: string
          site_id?: string
          size?: string
          stake?: string
          stats_version?: string
          variant?: string
        }
        Relationships: []
      }
      hero_report_rows: {
        Row: {
          big_blind: number
          cbet_flop: number
          cbet_flop_opp: number
          currency: string
          currency_minor_units: number
          fold_to_three_bet: number
          fold_to_three_bet_opp: number
          game_format: Database["public"]["Enums"]["game_format"]
          hand_class: string
          hand_id: string
          hand_key: string
          kind: number
          limit_type: string
          net: number
          net_bb_milli: number
          opp_mix: string | null
          owner_id: string
          pfr: number
          pfr_opp: number
          played_at: string | null
          players: number | null
          position: string
          pot_type: string
          rfi: number
          rfi_opp: number
          seat: number
          site_id: string
          size: string
          stack: string
          stake: string
          stats_version: string
          steal: number
          steal_opp: number
          street: string
          table_name: string | null
          three_bet: number
          three_bet_opp: number
          variant: string
          vpip: number
          vpip_opp: number
          wsd: number
          wsd_opp: number
          wtsd: number
          wtsd_opp: number
          wwsf: number
          wwsf_opp: number
        }
        Insert: {
          big_blind: number
          cbet_flop: number
          cbet_flop_opp: number
          currency: string
          currency_minor_units: number
          fold_to_three_bet: number
          fold_to_three_bet_opp: number
          game_format: Database["public"]["Enums"]["game_format"]
          hand_class: string
          hand_id: string
          hand_key: string
          kind: number
          limit_type: string
          net: number
          net_bb_milli: number
          opp_mix?: string | null
          owner_id: string
          pfr: number
          pfr_opp: number
          played_at?: string | null
          players?: number | null
          position: string
          pot_type: string
          rfi: number
          rfi_opp: number
          seat: number
          site_id: string
          size: string
          stack: string
          stake: string
          stats_version: string
          steal: number
          steal_opp: number
          street: string
          table_name?: string | null
          three_bet: number
          three_bet_opp: number
          variant: string
          vpip: number
          vpip_opp: number
          wsd: number
          wsd_opp: number
          wtsd: number
          wtsd_opp: number
          wwsf: number
          wwsf_opp: number
        }
        Update: {
          big_blind?: number
          cbet_flop?: number
          cbet_flop_opp?: number
          currency?: string
          currency_minor_units?: number
          fold_to_three_bet?: number
          fold_to_three_bet_opp?: number
          game_format?: Database["public"]["Enums"]["game_format"]
          hand_class?: string
          hand_id?: string
          hand_key?: string
          kind?: number
          limit_type?: string
          net?: number
          net_bb_milli?: number
          opp_mix?: string | null
          owner_id?: string
          pfr?: number
          pfr_opp?: number
          played_at?: string | null
          players?: number | null
          position?: string
          pot_type?: string
          rfi?: number
          rfi_opp?: number
          seat?: number
          site_id?: string
          size?: string
          stack?: string
          stake?: string
          stats_version?: string
          steal?: number
          steal_opp?: number
          street?: string
          table_name?: string | null
          three_bet?: number
          three_bet_opp?: number
          variant?: string
          vpip?: number
          vpip_opp?: number
          wsd?: number
          wsd_opp?: number
          wtsd?: number
          wtsd_opp?: number
          wwsf?: number
          wwsf_opp?: number
        }
        Relationships: []
      }
      hero_rollups: {
        Row: {
          bet_flop: number
          bet_river: number
          bet_turn: number
          big_blind: number
          call_cbet_flop: number
          call_cbet_river: number
          call_cbet_turn: number
          call_flop: number
          call_four_bet: number
          call_river: number
          call_steal: number
          call_three_bet: number
          call_turn: number
          cashed_out: number
          cashout_risk: number
          cbet_flop: number
          cbet_flop_opp: number
          cbet_river: number
          cbet_river_opp: number
          cbet_turn: number
          cbet_turn_opp: number
          check_flop: number
          check_raise_flop: number
          check_raise_flop_opp: number
          check_raise_river: number
          check_raise_river_opp: number
          check_raise_turn: number
          check_raise_turn_opp: number
          check_river: number
          check_turn: number
          cold_call: number
          cold_call_opp: number
          contributed: number
          currency: string
          currency_minor_units: number
          day: string
          donk_flop: number
          donk_flop_opp: number
          donk_river: number
          donk_river_opp: number
          donk_turn: number
          donk_turn_opp: number
          five_bet: number
          five_bet_opp: number
          flop_seen: number
          fold_flop: number
          fold_river: number
          fold_to_cbet_flop: number
          fold_to_cbet_flop_opp: number
          fold_to_cbet_river: number
          fold_to_cbet_river_opp: number
          fold_to_cbet_turn: number
          fold_to_cbet_turn_opp: number
          fold_to_four_bet: number
          fold_to_four_bet_opp: number
          fold_to_steal: number
          fold_to_steal_opp: number
          fold_to_three_bet: number
          fold_to_three_bet_opp: number
          fold_turn: number
          four_bet: number
          four_bet_opp: number
          game_format: Database["public"]["Enums"]["game_format"]
          hands: number
          iso: number
          iso_opp: number
          kind: number
          limit_type: string
          limp: number
          limp_opp: number
          net: number
          net_bb_milli: number
          out_of_pot: number
          owner_id: string
          pfr: number
          pfr_opp: number
          position: string
          raise_cbet_flop: number
          raise_cbet_river: number
          raise_cbet_turn: number
          raise_flop: number
          raise_river: number
          raise_turn: number
          raise_vs_four_bet: number
          raise_vs_three_bet: number
          rake_paid: number
          rfi: number
          rfi_opp: number
          river_seen: number
          sd_net: number
          sd_net_bb_milli: number
          site_id: string
          size: string
          small_blind: number
          squeeze: number
          squeeze_opp: number
          stake: string
          stats_version: string
          steal: number
          steal_opp: number
          three_bet: number
          three_bet_opp: number
          three_bet_vs_steal: number
          turn_seen: number
          variant: string
          vpip: number
          vpip_opp: number
          won: number
          wsd: number
          wsd_opp: number
          wtsd: number
          wtsd_opp: number
          wwsf: number
          wwsf_opp: number
        }
        Insert: {
          bet_flop?: number
          bet_river?: number
          bet_turn?: number
          big_blind: number
          call_cbet_flop?: number
          call_cbet_river?: number
          call_cbet_turn?: number
          call_flop?: number
          call_four_bet?: number
          call_river?: number
          call_steal?: number
          call_three_bet?: number
          call_turn?: number
          cashed_out?: number
          cashout_risk?: number
          cbet_flop?: number
          cbet_flop_opp?: number
          cbet_river?: number
          cbet_river_opp?: number
          cbet_turn?: number
          cbet_turn_opp?: number
          check_flop?: number
          check_raise_flop?: number
          check_raise_flop_opp?: number
          check_raise_river?: number
          check_raise_river_opp?: number
          check_raise_turn?: number
          check_raise_turn_opp?: number
          check_river?: number
          check_turn?: number
          cold_call?: number
          cold_call_opp?: number
          contributed?: number
          currency: string
          currency_minor_units: number
          day: string
          donk_flop?: number
          donk_flop_opp?: number
          donk_river?: number
          donk_river_opp?: number
          donk_turn?: number
          donk_turn_opp?: number
          five_bet?: number
          five_bet_opp?: number
          flop_seen?: number
          fold_flop?: number
          fold_river?: number
          fold_to_cbet_flop?: number
          fold_to_cbet_flop_opp?: number
          fold_to_cbet_river?: number
          fold_to_cbet_river_opp?: number
          fold_to_cbet_turn?: number
          fold_to_cbet_turn_opp?: number
          fold_to_four_bet?: number
          fold_to_four_bet_opp?: number
          fold_to_steal?: number
          fold_to_steal_opp?: number
          fold_to_three_bet?: number
          fold_to_three_bet_opp?: number
          fold_turn?: number
          four_bet?: number
          four_bet_opp?: number
          game_format: Database["public"]["Enums"]["game_format"]
          hands?: number
          iso?: number
          iso_opp?: number
          kind: number
          limit_type: string
          limp?: number
          limp_opp?: number
          net?: number
          net_bb_milli?: number
          out_of_pot?: number
          owner_id: string
          pfr?: number
          pfr_opp?: number
          position: string
          raise_cbet_flop?: number
          raise_cbet_river?: number
          raise_cbet_turn?: number
          raise_flop?: number
          raise_river?: number
          raise_turn?: number
          raise_vs_four_bet?: number
          raise_vs_three_bet?: number
          rake_paid?: number
          rfi?: number
          rfi_opp?: number
          river_seen?: number
          sd_net?: number
          sd_net_bb_milli?: number
          site_id: string
          size: string
          small_blind: number
          squeeze?: number
          squeeze_opp?: number
          stake: string
          stats_version: string
          steal?: number
          steal_opp?: number
          three_bet?: number
          three_bet_opp?: number
          three_bet_vs_steal?: number
          turn_seen?: number
          variant: string
          vpip?: number
          vpip_opp?: number
          won?: number
          wsd?: number
          wsd_opp?: number
          wtsd?: number
          wtsd_opp?: number
          wwsf?: number
          wwsf_opp?: number
        }
        Update: {
          bet_flop?: number
          bet_river?: number
          bet_turn?: number
          big_blind?: number
          call_cbet_flop?: number
          call_cbet_river?: number
          call_cbet_turn?: number
          call_flop?: number
          call_four_bet?: number
          call_river?: number
          call_steal?: number
          call_three_bet?: number
          call_turn?: number
          cashed_out?: number
          cashout_risk?: number
          cbet_flop?: number
          cbet_flop_opp?: number
          cbet_river?: number
          cbet_river_opp?: number
          cbet_turn?: number
          cbet_turn_opp?: number
          check_flop?: number
          check_raise_flop?: number
          check_raise_flop_opp?: number
          check_raise_river?: number
          check_raise_river_opp?: number
          check_raise_turn?: number
          check_raise_turn_opp?: number
          check_river?: number
          check_turn?: number
          cold_call?: number
          cold_call_opp?: number
          contributed?: number
          currency?: string
          currency_minor_units?: number
          day?: string
          donk_flop?: number
          donk_flop_opp?: number
          donk_river?: number
          donk_river_opp?: number
          donk_turn?: number
          donk_turn_opp?: number
          five_bet?: number
          five_bet_opp?: number
          flop_seen?: number
          fold_flop?: number
          fold_river?: number
          fold_to_cbet_flop?: number
          fold_to_cbet_flop_opp?: number
          fold_to_cbet_river?: number
          fold_to_cbet_river_opp?: number
          fold_to_cbet_turn?: number
          fold_to_cbet_turn_opp?: number
          fold_to_four_bet?: number
          fold_to_four_bet_opp?: number
          fold_to_steal?: number
          fold_to_steal_opp?: number
          fold_to_three_bet?: number
          fold_to_three_bet_opp?: number
          fold_turn?: number
          four_bet?: number
          four_bet_opp?: number
          game_format?: Database["public"]["Enums"]["game_format"]
          hands?: number
          iso?: number
          iso_opp?: number
          kind?: number
          limit_type?: string
          limp?: number
          limp_opp?: number
          net?: number
          net_bb_milli?: number
          out_of_pot?: number
          owner_id?: string
          pfr?: number
          pfr_opp?: number
          position?: string
          raise_cbet_flop?: number
          raise_cbet_river?: number
          raise_cbet_turn?: number
          raise_flop?: number
          raise_river?: number
          raise_turn?: number
          raise_vs_four_bet?: number
          raise_vs_three_bet?: number
          rake_paid?: number
          rfi?: number
          rfi_opp?: number
          river_seen?: number
          sd_net?: number
          sd_net_bb_milli?: number
          site_id?: string
          size?: string
          small_blind?: number
          squeeze?: number
          squeeze_opp?: number
          stake?: string
          stats_version?: string
          steal?: number
          steal_opp?: number
          three_bet?: number
          three_bet_opp?: number
          three_bet_vs_steal?: number
          turn_seen?: number
          variant?: string
          vpip?: number
          vpip_opp?: number
          won?: number
          wsd?: number
          wsd_opp?: number
          wtsd?: number
          wtsd_opp?: number
          wwsf?: number
          wwsf_opp?: number
        }
        Relationships: []
      }
      hud_layouts: {
        Row: {
          body: Json | null
          key: string
          kind: string
          owner_id: string
          synced_at: string
          updated_at: number
        }
        Insert: {
          body?: Json | null
          key: string
          kind: string
          owner_id: string
          synced_at?: string
          updated_at: number
        }
        Update: {
          body?: Json | null
          key?: string
          kind?: string
          owner_id?: string
          synced_at?: string
          updated_at?: number
        }
        Relationships: []
      }
      ingest_rate_limit: {
        Row: {
          bucket: string
          hits: number
          window_start: string
        }
        Insert: {
          bucket: string
          hits?: number
          window_start?: string
        }
        Update: {
          bucket?: string
          hits?: number
          window_start?: string
        }
        Relationships: []
      }
      lesson_cards: {
        Row: {
          created_at: string
          due_at: string
          ease: number
          exercise_id: string
          id: string
          interval_days: number
          item: Json
          item_key: string
          kind: string
          lapses: number
          last_grade: string | null
          last_reviewed_at: string | null
          lesson_id: string
          owner_id: string
          reps: number
          reviews: number
        }
        Insert: {
          created_at?: string
          due_at?: string
          ease?: number
          exercise_id: string
          id?: string
          interval_days?: number
          item: Json
          item_key: string
          kind: string
          lapses?: number
          last_grade?: string | null
          last_reviewed_at?: string | null
          lesson_id: string
          owner_id: string
          reps?: number
          reviews?: number
        }
        Update: {
          created_at?: string
          due_at?: string
          ease?: number
          exercise_id?: string
          id?: string
          interval_days?: number
          item?: Json
          item_key?: string
          kind?: string
          lapses?: number
          last_grade?: string | null
          last_reviewed_at?: string | null
          lesson_id?: string
          owner_id?: string
          reps?: number
          reviews?: number
        }
        Relationships: []
      }
      lesson_progress: {
        Row: {
          exercises: Json
          lesson_id: string
          owner_id: string
          passed_at: string | null
          started_at: string
          status: string
          updated_at: string
        }
        Insert: {
          exercises?: Json
          lesson_id: string
          owner_id: string
          passed_at?: string | null
          started_at?: string
          status?: string
          updated_at?: string
        }
        Update: {
          exercises?: Json
          lesson_id?: string
          owner_id?: string
          passed_at?: string | null
          started_at?: string
          status?: string
          updated_at?: string
        }
        Relationships: []
      }
      library_counts_stale: {
        Row: {
          owner_id: string
          since: string
        }
        Insert: {
          owner_id: string
          since?: string
        }
        Update: {
          owner_id?: string
          since?: string
        }
        Relationships: []
      }
      library_hand_counts: {
        Row: {
          big_blind: number | null
          currency: string
          currency_minor_units: number
          currency_symbol: string | null
          game_format: Database["public"]["Enums"]["game_format"]
          hands: number
          limit_type: string
          month: string
          owner_id: string
          position: string
          result: string
          site: string
          site_anonymization: Database["public"]["Enums"]["site_anonymization"]
          size: string
          small_blind: number | null
          stake: string
          variant: string
        }
        Insert: {
          big_blind?: number | null
          currency: string
          currency_minor_units: number
          currency_symbol?: string | null
          game_format: Database["public"]["Enums"]["game_format"]
          hands: number
          limit_type: string
          month: string
          owner_id: string
          position: string
          result: string
          site: string
          site_anonymization: Database["public"]["Enums"]["site_anonymization"]
          size: string
          small_blind?: number | null
          stake: string
          variant: string
        }
        Update: {
          big_blind?: number | null
          currency?: string
          currency_minor_units?: number
          currency_symbol?: string | null
          game_format?: Database["public"]["Enums"]["game_format"]
          hands?: number
          limit_type?: string
          month?: string
          owner_id?: string
          position?: string
          result?: string
          site?: string
          site_anonymization?: Database["public"]["Enums"]["site_anonymization"]
          size?: string
          small_blind?: number | null
          stake?: string
          variant?: string
        }
        Relationships: []
      }
      library_hero_counts: {
        Row: {
          big_blind: number | null
          currency: string
          currency_minor_units: number
          currency_symbol: string | null
          ev_version: string
          game_format: Database["public"]["Enums"]["game_format"]
          hands: number
          limit_type: string
          month: string
          owner_id: string
          position: string
          pot_type: string
          result: string
          site: string
          site_anonymization: Database["public"]["Enums"]["site_anonymization"]
          size: string
          small_blind: number | null
          stack: string
          stake: string
          stats_version: string
          variant: string
        }
        Insert: {
          big_blind?: number | null
          currency: string
          currency_minor_units: number
          currency_symbol?: string | null
          ev_version: string
          game_format: Database["public"]["Enums"]["game_format"]
          hands: number
          limit_type: string
          month: string
          owner_id: string
          position: string
          pot_type: string
          result: string
          site: string
          site_anonymization: Database["public"]["Enums"]["site_anonymization"]
          size: string
          small_blind?: number | null
          stack: string
          stake: string
          stats_version: string
          variant: string
        }
        Update: {
          big_blind?: number | null
          currency?: string
          currency_minor_units?: number
          currency_symbol?: string | null
          ev_version?: string
          game_format?: Database["public"]["Enums"]["game_format"]
          hands?: number
          limit_type?: string
          month?: string
          owner_id?: string
          position?: string
          pot_type?: string
          result?: string
          site?: string
          site_anonymization?: Database["public"]["Enums"]["site_anonymization"]
          size?: string
          small_blind?: number | null
          stack?: string
          stake?: string
          stats_version?: string
          variant?: string
        }
        Relationships: []
      }
      moderation_actions: {
        Row: {
          action: string
          actor_id: string | null
          created_at: string
          details: Json
          id: number
          reason: string | null
          subject_id: string | null
          target_id: string
          target_type: string
        }
        Insert: {
          action: string
          actor_id?: string | null
          created_at?: string
          details?: Json
          id?: never
          reason?: string | null
          subject_id?: string | null
          target_id: string
          target_type: string
        }
        Update: {
          action?: string
          actor_id?: string | null
          created_at?: string
          details?: Json
          id?: never
          reason?: string | null
          subject_id?: string | null
          target_id?: string
          target_type?: string
        }
        Relationships: []
      }
      notifications: {
        Row: {
          actor_id: string | null
          comment_id: string | null
          created_at: string
          id: number
          kind: string
          post_id: string
          read_at: string | null
          user_id: string
        }
        Insert: {
          actor_id?: string | null
          comment_id?: string | null
          created_at?: string
          id?: never
          kind: string
          post_id: string
          read_at?: string | null
          user_id: string
        }
        Update: {
          actor_id?: string | null
          comment_id?: string | null
          created_at?: string
          id?: never
          kind?: string
          post_id?: string
          read_at?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "notifications_comment_id_fkey"
            columns: ["comment_id"]
            isOneToOne: false
            referencedRelation: "comments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notifications_post_id_fkey"
            columns: ["post_id"]
            isOneToOne: false
            referencedRelation: "posts"
            referencedColumns: ["id"]
          },
        ]
      }
      plan_limits: {
        Row: {
          daily_flop_cap: number | null
          daily_hand_cap: number | null
          features: string[]
          hand_cap: number | null
          plan: string
          updated_at: string
        }
        Insert: {
          daily_flop_cap?: number | null
          daily_hand_cap?: number | null
          features?: string[]
          hand_cap?: number | null
          plan: string
          updated_at?: string
        }
        Update: {
          daily_flop_cap?: number | null
          daily_hand_cap?: number | null
          features?: string[]
          hand_cap?: number | null
          plan?: string
          updated_at?: string
        }
        Relationships: []
      }
      player_notes: {
        Row: {
          note: string
          owner_id: string
          player: string
          site: string
          tags: string[]
          updated_at: string
        }
        Insert: {
          note?: string
          owner_id: string
          player: string
          site: string
          tags?: string[]
          updated_at?: string
        }
        Update: {
          note?: string
          owner_id?: string
          player?: string
          site?: string
          tags?: string[]
          updated_at?: string
        }
        Relationships: []
      }
      player_stats: {
        Row: {
          bets: number
          big_blind: number
          calls: number
          cbet_flop: number
          cbet_flop_opp: number
          currency: string
          first_played_at: string | null
          fold_to_cbet_flop: number
          fold_to_cbet_flop_opp: number
          fold_to_three_bet: number
          fold_to_three_bet_opp: number
          folds: number
          game_format: Database["public"]["Enums"]["game_format"]
          hands: number
          hero_hands: number
          hero_money_hands: number
          hero_net_bb_milli: number
          last_played_at: string | null
          limit_type: string
          owner_id: string
          pfr: number
          pfr_opp: number
          player: string
          raises: number
          seen_exact: boolean
          site_anonymization: Database["public"]["Enums"]["site_anonymization"]
          site_id: string
          size: string
          stats_version: string
          three_bet: number
          three_bet_opp: number
          variant: string
          vpip: number
          vpip_opp: number
          wsd: number
          wsd_opp: number
          wtsd: number
          wtsd_opp: number
        }
        Insert: {
          bets?: number
          big_blind: number
          calls?: number
          cbet_flop?: number
          cbet_flop_opp?: number
          currency: string
          first_played_at?: string | null
          fold_to_cbet_flop?: number
          fold_to_cbet_flop_opp?: number
          fold_to_three_bet?: number
          fold_to_three_bet_opp?: number
          folds?: number
          game_format: Database["public"]["Enums"]["game_format"]
          hands?: number
          hero_hands?: number
          hero_money_hands?: number
          hero_net_bb_milli?: number
          last_played_at?: string | null
          limit_type: string
          owner_id: string
          pfr?: number
          pfr_opp?: number
          player: string
          raises?: number
          seen_exact?: boolean
          site_anonymization: Database["public"]["Enums"]["site_anonymization"]
          site_id: string
          size: string
          stats_version: string
          three_bet?: number
          three_bet_opp?: number
          variant: string
          vpip?: number
          vpip_opp?: number
          wsd?: number
          wsd_opp?: number
          wtsd?: number
          wtsd_opp?: number
        }
        Update: {
          bets?: number
          big_blind?: number
          calls?: number
          cbet_flop?: number
          cbet_flop_opp?: number
          currency?: string
          first_played_at?: string | null
          fold_to_cbet_flop?: number
          fold_to_cbet_flop_opp?: number
          fold_to_three_bet?: number
          fold_to_three_bet_opp?: number
          folds?: number
          game_format?: Database["public"]["Enums"]["game_format"]
          hands?: number
          hero_hands?: number
          hero_money_hands?: number
          hero_net_bb_milli?: number
          last_played_at?: string | null
          limit_type?: string
          owner_id?: string
          pfr?: number
          pfr_opp?: number
          player?: string
          raises?: number
          seen_exact?: boolean
          site_anonymization?: Database["public"]["Enums"]["site_anonymization"]
          site_id?: string
          size?: string
          stats_version?: string
          three_bet?: number
          three_bet_opp?: number
          variant?: string
          vpip?: number
          vpip_opp?: number
          wsd?: number
          wsd_opp?: number
          wtsd?: number
          wtsd_opp?: number
        }
        Relationships: []
      }
      player_type_changes: {
        Row: {
          after_hand: string | null
          changed_at: string
          owner_id: string
          player: string
          site_id: string
          stats_version: string
        }
        Insert: {
          after_hand?: string | null
          changed_at?: string
          owner_id: string
          player: string
          site_id: string
          stats_version: string
        }
        Update: {
          after_hand?: string | null
          changed_at?: string
          owner_id?: string
          player?: string
          site_id?: string
          stats_version?: string
        }
        Relationships: []
      }
      player_types: {
        Row: {
          kind: string
          n: number
          owner_id: string
          pfr: number
          player: string
          site_id: string
          stats_version: string
          updated_at: string
          vpip: number
        }
        Insert: {
          kind: string
          n: number
          owner_id: string
          pfr: number
          player: string
          site_id: string
          stats_version: string
          updated_at?: string
          vpip: number
        }
        Update: {
          kind?: string
          n?: number
          owner_id?: string
          pfr?: number
          player?: string
          site_id?: string
          stats_version?: string
          updated_at?: string
          vpip?: number
        }
        Relationships: []
      }
      poll_votes: {
        Row: {
          choice: string
          created_at: string
          post_id: string
          size_pct: number | null
          user_id: string
        }
        Insert: {
          choice: string
          created_at?: string
          post_id: string
          size_pct?: number | null
          user_id: string
        }
        Update: {
          choice?: string
          created_at?: string
          post_id?: string
          size_pct?: number | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "poll_votes_post_id_fkey"
            columns: ["post_id"]
            isOneToOne: false
            referencedRelation: "post_polls"
            referencedColumns: ["post_id"]
          },
        ]
      }
      pool_hand_seats: {
        Row: {
          field_key: string
          hand_id: string
          membership_version: string
          owner_id: string
          seats: Json
          site_id: string
        }
        Insert: {
          field_key: string
          hand_id: string
          membership_version: string
          owner_id: string
          seats: Json
          site_id: string
        }
        Update: {
          field_key?: string
          hand_id?: string
          membership_version?: string
          owner_id?: string
          seats?: Json
          site_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "pool_hand_seats_hand_id_fkey"
            columns: ["hand_id"]
            isOneToOne: true
            referencedRelation: "hands"
            referencedColumns: ["id"]
          },
        ]
      }
      pool_player_stats: {
        Row: {
          field_key: string
          made: number
          membership_version: string
          opp: number
          owner_id: string
          player: string
          site_id: string
          stat: string
        }
        Insert: {
          field_key: string
          made?: number
          membership_version: string
          opp?: number
          owner_id: string
          player: string
          site_id: string
          stat: string
        }
        Update: {
          field_key?: string
          made?: number
          membership_version?: string
          opp?: number
          owner_id?: string
          player?: string
          site_id?: string
          stat?: string
        }
        Relationships: []
      }
      pool_players: {
        Row: {
          field_key: string
          hands: number
          membership_version: string
          net_bb: number
          net_bb_sq: number
          owner_id: string
          player: string
          seats: number
          site_id: string
        }
        Insert: {
          field_key: string
          hands?: number
          membership_version: string
          net_bb?: number
          net_bb_sq?: number
          owner_id: string
          player: string
          seats?: number
          site_id: string
        }
        Update: {
          field_key?: string
          hands?: number
          membership_version?: string
          net_bb?: number
          net_bb_sq?: number
          owner_id?: string
          player?: string
          seats?: number
          site_id?: string
        }
        Relationships: []
      }
      post_polls: {
        Row: {
          created_at: string
          hide_hero_cards: boolean
          options: string[]
          post_id: string
          published_hand_id: string
          stop_index: number
        }
        Insert: {
          created_at?: string
          hide_hero_cards?: boolean
          options: string[]
          post_id: string
          published_hand_id: string
          stop_index: number
        }
        Update: {
          created_at?: string
          hide_hero_cards?: boolean
          options?: string[]
          post_id?: string
          published_hand_id?: string
          stop_index?: number
        }
        Relationships: [
          {
            foreignKeyName: "post_polls_post_id_fkey"
            columns: ["post_id"]
            isOneToOne: true
            referencedRelation: "posts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "post_polls_published_hand_id_fkey"
            columns: ["published_hand_id"]
            isOneToOne: false
            referencedRelation: "published_hands"
            referencedColumns: ["id"]
          },
        ]
      }
      post_votes: {
        Row: {
          created_at: string
          post_id: string
          user_id: string
          value: number
          weight: number
        }
        Insert: {
          created_at?: string
          post_id: string
          user_id: string
          value: number
          weight: number
        }
        Update: {
          created_at?: string
          post_id?: string
          user_id?: string
          value?: number
          weight?: number
        }
        Relationships: [
          {
            foreignKeyName: "post_votes_post_id_fkey"
            columns: ["post_id"]
            isOneToOne: false
            referencedRelation: "posts"
            referencedColumns: ["id"]
          },
        ]
      }
      posts: {
        Row: {
          author_id: string | null
          board_id: string
          body: string
          body_fingerprint: string | null
          comment_count: number
          controversy: number | null
          created_at: string
          deleted_at: string | null
          downvotes: number
          edited_at: string | null
          hot_rank: number | null
          id: string
          is_locked: boolean
          is_pinned: boolean
          kind: string
          lang: unknown
          last_comment_seq: number
          public_id: string
          published_hand_id: string | null
          score: number
          search_tsv: unknown
          slug: string | null
          status: string
          title: string
          upvotes: number
        }
        Insert: {
          author_id?: string | null
          board_id: string
          body?: string
          body_fingerprint?: string | null
          comment_count?: number
          controversy?: number | null
          created_at?: string
          deleted_at?: string | null
          downvotes?: number
          edited_at?: string | null
          hot_rank?: number | null
          id?: string
          is_locked?: boolean
          is_pinned?: boolean
          kind: string
          lang?: unknown
          last_comment_seq?: number
          public_id: string
          published_hand_id?: string | null
          score?: number
          search_tsv?: unknown
          slug?: string | null
          status?: string
          title: string
          upvotes?: number
        }
        Update: {
          author_id?: string | null
          board_id?: string
          body?: string
          body_fingerprint?: string | null
          comment_count?: number
          controversy?: number | null
          created_at?: string
          deleted_at?: string | null
          downvotes?: number
          edited_at?: string | null
          hot_rank?: number | null
          id?: string
          is_locked?: boolean
          is_pinned?: boolean
          kind?: string
          lang?: unknown
          last_comment_seq?: number
          public_id?: string
          published_hand_id?: string | null
          score?: number
          search_tsv?: unknown
          slug?: string | null
          status?: string
          title?: string
          upvotes?: number
        }
        Relationships: [
          {
            foreignKeyName: "posts_board_id_fkey"
            columns: ["board_id"]
            isOneToOne: false
            referencedRelation: "boards"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "posts_published_hand_id_fkey"
            columns: ["published_hand_id"]
            isOneToOne: false
            referencedRelation: "published_hands"
            referencedColumns: ["id"]
          },
        ]
      }
      preflop_chart_sets: {
        Row: {
          created_at: string
          format_version: number
          game_format: string
          id: string
          name: string
          nodes: Json
          owner_id: string
          stack_max_bb: number
          stack_min_bb: number
          table_size: number
          updated_at: string
        }
        Insert: {
          created_at?: string
          format_version?: number
          game_format: string
          id?: string
          name: string
          nodes?: Json
          owner_id?: string
          stack_max_bb: number
          stack_min_bb: number
          table_size: number
          updated_at?: string
        }
        Update: {
          created_at?: string
          format_version?: number
          game_format?: string
          id?: string
          name?: string
          nodes?: Json
          owner_id?: string
          stack_max_bb?: number
          stack_min_bb?: number
          table_size?: number
          updated_at?: string
        }
        Relationships: []
      }
      preflop_decision_rows: {
        Row: {
          action: string
          action_index: number
          analysis_version: string
          depth_band: number
          ev_loss_bb: number
          game_format: string
          grade: string | null
          hand_class: number
          hand_id: string
          hero_position: string
          node_key: string
          ord: number
          owner_id: string
          played_at: string | null
          scenario: string
          table_size: number
        }
        Insert: {
          action: string
          action_index: number
          analysis_version: string
          depth_band: number
          ev_loss_bb: number
          game_format: string
          grade?: string | null
          hand_class: number
          hand_id: string
          hero_position: string
          node_key: string
          ord: number
          owner_id: string
          played_at?: string | null
          scenario: string
          table_size: number
        }
        Update: {
          action?: string
          action_index?: number
          analysis_version?: string
          depth_band?: number
          ev_loss_bb?: number
          game_format?: string
          grade?: string | null
          hand_class?: number
          hand_id?: string
          hero_position?: string
          node_key?: string
          ord?: number
          owner_id?: string
          played_at?: string | null
          scenario?: string
          table_size?: number
        }
        Relationships: []
      }
      preflop_decision_totals: {
        Row: {
          action: string
          analysis_version: string
          decisions: number
          depth_band: number
          ev_loss_bb: number
          game_format: string
          hand_class: number
          node_key: string
          owner_id: string
          table_size: number
        }
        Insert: {
          action: string
          analysis_version: string
          decisions: number
          depth_band: number
          ev_loss_bb: number
          game_format: string
          hand_class: number
          node_key: string
          owner_id: string
          table_size: number
        }
        Update: {
          action?: string
          analysis_version?: string
          decisions?: number
          depth_band?: number
          ev_loss_bb?: number
          game_format?: string
          hand_class?: number
          node_key?: string
          owner_id?: string
          table_size?: number
        }
        Relationships: []
      }
      pro_waitlist: {
        Row: {
          created_at: string
          email: string
          id: number
          locale: string
          source: string
          user_id: string | null
        }
        Insert: {
          created_at?: string
          email: string
          id?: never
          locale?: string
          source: string
          user_id?: string | null
        }
        Update: {
          created_at?: string
          email?: string
          id?: never
          locale?: string
          source?: string
          user_id?: string | null
        }
        Relationships: []
      }
      profiles: {
        Row: {
          aof_access: boolean
          ban_reason: string | null
          banned_until: string | null
          billing_customer_id: string | null
          billing_event_at: string | null
          billing_subscription_id: string | null
          created_at: string
          current_period_end: string | null
          digest: string
          id: string
          is_shadowbanned: boolean
          karma: number
          plan: string
          plan_period: string | null
          plan_status: string | null
          plan_updated_at: string | null
          role: Database["public"]["Enums"]["profile_role"]
          unsubscribe_token: string
          username: string
          username_changed_at: string | null
          username_lower: string | null
        }
        Insert: {
          aof_access?: boolean
          ban_reason?: string | null
          banned_until?: string | null
          billing_customer_id?: string | null
          billing_event_at?: string | null
          billing_subscription_id?: string | null
          created_at?: string
          current_period_end?: string | null
          digest?: string
          id: string
          is_shadowbanned?: boolean
          karma?: number
          plan?: string
          plan_period?: string | null
          plan_status?: string | null
          plan_updated_at?: string | null
          role?: Database["public"]["Enums"]["profile_role"]
          unsubscribe_token?: string
          username: string
          username_changed_at?: string | null
          username_lower?: string | null
        }
        Update: {
          aof_access?: boolean
          ban_reason?: string | null
          banned_until?: string | null
          billing_customer_id?: string | null
          billing_event_at?: string | null
          billing_subscription_id?: string | null
          created_at?: string
          current_period_end?: string | null
          digest?: string
          id?: string
          is_shadowbanned?: boolean
          karma?: number
          plan?: string
          plan_period?: string | null
          plan_status?: string | null
          plan_updated_at?: string | null
          role?: Database["public"]["Enums"]["profile_role"]
          unsubscribe_token?: string
          username?: string
          username_changed_at?: string | null
          username_lower?: string | null
        }
        Relationships: []
      }
      publish_blocked_sites: {
        Row: {
          created_at: string
          reason: string | null
          site: string
        }
        Insert: {
          created_at?: string
          reason?: string | null
          site: string
        }
        Update: {
          created_at?: string
          reason?: string | null
          site?: string
        }
        Relationships: []
      }
      published_hand_sources: {
        Row: {
          author_id: string
          hand_id: string | null
          published_id: string
        }
        Insert: {
          author_id: string
          hand_id?: string | null
          published_id: string
        }
        Update: {
          author_id?: string
          hand_id?: string | null
          published_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "published_hand_sources_hand_id_fkey"
            columns: ["hand_id"]
            isOneToOne: false
            referencedRelation: "hands"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "published_hand_sources_published_id_fkey"
            columns: ["published_id"]
            isOneToOne: true
            referencedRelation: "published_hands"
            referencedColumns: ["id"]
          },
        ]
      }
      published_hands: {
        Row: {
          ante: number | null
          author_id: string | null
          big_blind: number | null
          board_cards: string[]
          created_at: string
          currency: string | null
          currency_minor_units: number | null
          currency_symbol: string | null
          deleted_at: string | null
          fast_fold: string | null
          game_format: Database["public"]["Enums"]["game_format"]
          hero_cards: string[]
          hero_hand_class: string | null
          hero_position: string | null
          hero_profit: number | null
          id: string
          limit_type: string | null
          max_seats: number | null
          mode: Database["public"]["Enums"]["publish_mode"]
          phf: Json
          played_on: string | null
          player_count: number | null
          public_id: string
          site: string
          site_anonymization: Database["public"]["Enums"]["site_anonymization"]
          small_blind: number | null
          stakes_label: string | null
          status: string
          street_reached: string | null
          title: string | null
          total_pot: number | null
          variant: string | null
          went_to_showdown: boolean | null
        }
        Insert: {
          ante?: number | null
          author_id?: string | null
          big_blind?: number | null
          board_cards?: string[]
          created_at?: string
          currency?: string | null
          currency_minor_units?: number | null
          currency_symbol?: string | null
          deleted_at?: string | null
          fast_fold?: string | null
          game_format?: Database["public"]["Enums"]["game_format"]
          hero_cards?: string[]
          hero_hand_class?: string | null
          hero_position?: string | null
          hero_profit?: number | null
          id?: string
          limit_type?: string | null
          max_seats?: number | null
          mode: Database["public"]["Enums"]["publish_mode"]
          phf: Json
          played_on?: string | null
          player_count?: number | null
          public_id: string
          site: string
          site_anonymization?: Database["public"]["Enums"]["site_anonymization"]
          small_blind?: number | null
          stakes_label?: string | null
          status?: string
          street_reached?: string | null
          title?: string | null
          total_pot?: number | null
          variant?: string | null
          went_to_showdown?: boolean | null
        }
        Update: {
          ante?: number | null
          author_id?: string | null
          big_blind?: number | null
          board_cards?: string[]
          created_at?: string
          currency?: string | null
          currency_minor_units?: number | null
          currency_symbol?: string | null
          deleted_at?: string | null
          fast_fold?: string | null
          game_format?: Database["public"]["Enums"]["game_format"]
          hero_cards?: string[]
          hero_hand_class?: string | null
          hero_position?: string | null
          hero_profit?: number | null
          id?: string
          limit_type?: string | null
          max_seats?: number | null
          mode?: Database["public"]["Enums"]["publish_mode"]
          phf?: Json
          played_on?: string | null
          player_count?: number | null
          public_id?: string
          site?: string
          site_anonymization?: Database["public"]["Enums"]["site_anonymization"]
          small_blind?: number | null
          stakes_label?: string | null
          status?: string
          street_reached?: string | null
          title?: string | null
          total_pot?: number | null
          variant?: string | null
          went_to_showdown?: boolean | null
        }
        Relationships: []
      }
      reports: {
        Row: {
          created_at: string
          details: string | null
          id: number
          reason: string
          reporter_id: string | null
          resolution: string | null
          resolved_at: string | null
          resolved_by: string | null
          status: string
          subject_id: string
          subject_type: string
        }
        Insert: {
          created_at?: string
          details?: string | null
          id?: never
          reason: string
          reporter_id?: string | null
          resolution?: string | null
          resolved_at?: string | null
          resolved_by?: string | null
          status?: string
          subject_id: string
          subject_type: string
        }
        Update: {
          created_at?: string
          details?: string | null
          id?: never
          reason?: string
          reporter_id?: string | null
          resolution?: string | null
          resolved_at?: string | null
          resolved_by?: string | null
          status?: string
          subject_id?: string
          subject_type?: string
        }
        Relationships: []
      }
      saved_filters: {
        Row: {
          deleted: boolean
          filter: Json | null
          id: string
          name: string
          owner_id: string
          screen: string
          seq: number
          synced_at: string
          updated_at: number
        }
        Insert: {
          deleted?: boolean
          filter?: Json | null
          id: string
          name: string
          owner_id: string
          screen: string
          seq?: number
          synced_at?: string
          updated_at: number
        }
        Update: {
          deleted?: boolean
          filter?: Json | null
          id?: string
          name?: string
          owner_id?: string
          screen?: string
          seq?: number
          synced_at?: string
          updated_at?: number
        }
        Relationships: []
      }
      saved_posts: {
        Row: {
          created_at: string
          post_id: string
          user_id: string
        }
        Insert: {
          created_at?: string
          post_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          post_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "saved_posts_post_id_fkey"
            columns: ["post_id"]
            isOneToOne: false
            referencedRelation: "posts"
            referencedColumns: ["id"]
          },
        ]
      }
      shares: {
        Row: {
          created_at: string
          hand_id: string | null
          id: string
          last_viewed_at: string | null
          owner_id: string
          phf: Json | null
          show_names: boolean
          slug: string
          spoilers: boolean
          standard_text: string | null
          title: string | null
          views: number
        }
        Insert: {
          created_at?: string
          hand_id?: string | null
          id?: string
          last_viewed_at?: string | null
          owner_id: string
          phf?: Json | null
          show_names?: boolean
          slug: string
          spoilers?: boolean
          standard_text?: string | null
          title?: string | null
          views?: number
        }
        Update: {
          created_at?: string
          hand_id?: string | null
          id?: string
          last_viewed_at?: string | null
          owner_id?: string
          phf?: Json | null
          show_names?: boolean
          slug?: string
          spoilers?: boolean
          standard_text?: string | null
          title?: string | null
          views?: number
        }
        Relationships: [
          {
            foreignKeyName: "shares_hand_id_fkey"
            columns: ["hand_id"]
            isOneToOne: false
            referencedRelation: "hands"
            referencedColumns: ["id"]
          },
        ]
      }
      solver_flop_claims: {
        Row: {
          claimed_at: string
          day: string
          flop: string
          owner_id: string
        }
        Insert: {
          claimed_at?: string
          day: string
          flop: string
          owner_id: string
        }
        Update: {
          claimed_at?: string
          day?: string
          flop?: string
          owner_id?: string
        }
        Relationships: []
      }
      study_plans: {
        Row: {
          analysis_version: string
          baseline: Json
          created_at: string
          focus: Json
          id: string
          kind: string
          owner_id: string
          updated_at: string
          week_start: string
        }
        Insert: {
          analysis_version: string
          baseline?: Json
          created_at?: string
          focus?: Json
          id?: string
          kind: string
          owner_id: string
          updated_at?: string
          week_start: string
        }
        Update: {
          analysis_version?: string
          baseline?: Json
          created_at?: string
          focus?: Json
          id?: string
          kind?: string
          owner_id?: string
          updated_at?: string
          week_start?: string
        }
        Relationships: []
      }
      study_tasks: {
        Row: {
          created_at: string
          done_at: string | null
          focus: number | null
          hand_id: string | null
          id: string
          kind: string
          match_family: string | null
          match_mode: string | null
          match_position: string | null
          match_spots: string[] | null
          ord: number
          owner_id: string
          plan_id: string
          ref: string
          spot_keys: string[] | null
          target: number
        }
        Insert: {
          created_at?: string
          done_at?: string | null
          focus?: number | null
          hand_id?: string | null
          id?: string
          kind: string
          match_family?: string | null
          match_mode?: string | null
          match_position?: string | null
          match_spots?: string[] | null
          ord: number
          owner_id: string
          plan_id: string
          ref: string
          spot_keys?: string[] | null
          target?: number
        }
        Update: {
          created_at?: string
          done_at?: string | null
          focus?: number | null
          hand_id?: string | null
          id?: string
          kind?: string
          match_family?: string | null
          match_mode?: string | null
          match_position?: string | null
          match_spots?: string[] | null
          ord?: number
          owner_id?: string
          plan_id?: string
          ref?: string
          spot_keys?: string[] | null
          target?: number
        }
        Relationships: [
          {
            foreignKeyName: "study_tasks_hand_id_fkey"
            columns: ["hand_id"]
            isOneToOne: false
            referencedRelation: "hands"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "study_tasks_plan_id_fkey"
            columns: ["plan_id"]
            isOneToOne: false
            referencedRelation: "study_plans"
            referencedColumns: ["id"]
          },
        ]
      }
      thread_subscriptions: {
        Row: {
          created_at: string
          level: string
          post_id: string
          user_id: string
        }
        Insert: {
          created_at?: string
          level: string
          post_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          level?: string
          post_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "thread_subscriptions_post_id_fkey"
            columns: ["post_id"]
            isOneToOne: false
            referencedRelation: "posts"
            referencedColumns: ["id"]
          },
        ]
      }
      tournament_settings: {
        Row: {
          created_at: string
          owner_id: string
          settings: Json
          site: string
          tournament_id: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          owner_id?: string
          settings?: Json
          site: string
          tournament_id: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          owner_id?: string
          settings?: Json
          site?: string
          tournament_id?: string
          updated_at?: string
        }
        Relationships: []
      }
      trainer_results: {
        Row: {
          created_at: string
          ev_loss_bb: number
          ev_loss_pot: number
          family: string
          grade: string
          hand_class: string | null
          id: number
          mode: string
          owner_id: string
          position: string | null
          score: number
          spot: string
        }
        Insert: {
          created_at?: string
          ev_loss_bb: number
          ev_loss_pot: number
          family: string
          grade: string
          hand_class?: string | null
          id?: never
          mode: string
          owner_id: string
          position?: string | null
          score: number
          spot?: string
        }
        Update: {
          created_at?: string
          ev_loss_bb?: number
          ev_loss_pot?: number
          family?: string
          grade?: string
          hand_class?: string | null
          id?: never
          mode?: string
          owner_id?: string
          position?: string | null
          score?: number
          spot?: string
        }
        Relationships: []
      }
      trainer_session_answers: {
        Row: {
          best: string
          board: string
          cards: string
          created_at: string
          ev_loss_bb: number
          grade: string
          hand_class: string | null
          id: number
          move: string
          owner_id: string
          position: string | null
          score: number
          session_id: string
          spot_key: string
          spot_ref: Json | null
          street: string
        }
        Insert: {
          best?: string
          board?: string
          cards: string
          created_at?: string
          ev_loss_bb: number
          grade: string
          hand_class?: string | null
          id?: never
          move: string
          owner_id: string
          position?: string | null
          score: number
          session_id: string
          spot_key: string
          spot_ref?: Json | null
          street: string
        }
        Update: {
          best?: string
          board?: string
          cards?: string
          created_at?: string
          ev_loss_bb?: number
          grade?: string
          hand_class?: string | null
          id?: never
          move?: string
          owner_id?: string
          position?: string | null
          score?: number
          session_id?: string
          spot_key?: string
          spot_ref?: Json | null
          street?: string
        }
        Relationships: [
          {
            foreignKeyName: "trainer_session_answers_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "trainer_sessions"
            referencedColumns: ["id"]
          },
        ]
      }
      trainer_sessions: {
        Row: {
          archived: boolean
          created_at: string
          id: string
          name: string
          owner_id: string
          played_at: string
          settings: Json
        }
        Insert: {
          archived?: boolean
          created_at?: string
          id: string
          name: string
          owner_id: string
          played_at?: string
          settings?: Json
        }
        Update: {
          archived?: boolean
          created_at?: string
          id?: string
          name?: string
          owner_id?: string
          played_at?: string
          settings?: Json
        }
        Relationships: []
      }
      unparsed_hands: {
        Row: {
          anonymiser_version: string | null
          client_version: string | null
          consented_at: string | null
          detected_site: string | null
          detection_confidence: number | null
          fingerprint: string
          first_seen_at: string
          guess_confidence: number | null
          guessed_site: string | null
          id: string
          last_seen_at: string
          message: string
          notes: string | null
          occurrences: number
          origin: Database["public"]["Enums"]["unparsed_origin"]
          os: string | null
          parser_version: string
          raw_text: string
          reason: string
          source_filename: string | null
          stage: Database["public"]["Enums"]["conversion_stage"]
          status: Database["public"]["Enums"]["unparsed_status"]
          submitted_by: string | null
        }
        Insert: {
          anonymiser_version?: string | null
          client_version?: string | null
          consented_at?: string | null
          detected_site?: string | null
          detection_confidence?: number | null
          fingerprint: string
          first_seen_at?: string
          guess_confidence?: number | null
          guessed_site?: string | null
          id?: string
          last_seen_at?: string
          message: string
          notes?: string | null
          occurrences?: number
          origin?: Database["public"]["Enums"]["unparsed_origin"]
          os?: string | null
          parser_version: string
          raw_text: string
          reason: string
          source_filename?: string | null
          stage: Database["public"]["Enums"]["conversion_stage"]
          status?: Database["public"]["Enums"]["unparsed_status"]
          submitted_by?: string | null
        }
        Update: {
          anonymiser_version?: string | null
          client_version?: string | null
          consented_at?: string | null
          detected_site?: string | null
          detection_confidence?: number | null
          fingerprint?: string
          first_seen_at?: string
          guess_confidence?: number | null
          guessed_site?: string | null
          id?: string
          last_seen_at?: string
          message?: string
          notes?: string | null
          occurrences?: number
          origin?: Database["public"]["Enums"]["unparsed_origin"]
          os?: string | null
          parser_version?: string
          raw_text?: string
          reason?: string
          source_filename?: string | null
          stage?: Database["public"]["Enums"]["conversion_stage"]
          status?: Database["public"]["Enums"]["unparsed_status"]
          submitted_by?: string | null
        }
        Relationships: []
      }
      username_blocked_terms: {
        Row: {
          match: string
          term: string
        }
        Insert: {
          match: string
          term: string
        }
        Update: {
          match?: string
          term?: string
        }
        Relationships: []
      }
      username_reservations: {
        Row: {
          created_at: string
          expires_at: string | null
          reason: string
          reserved_for: string | null
          username_lower: string
        }
        Insert: {
          created_at?: string
          expires_at?: string | null
          reason: string
          reserved_for?: string | null
          username_lower: string
        }
        Update: {
          created_at?: string
          expires_at?: string | null
          reason?: string
          reserved_for?: string | null
          username_lower?: string
        }
        Relationships: []
      }
    }
    Views: {
      mod_vote_overlap: {
        Row: {
          same_direction: number | null
          shared_votes: number | null
          user_a: string | null
          user_b: string | null
        }
        Relationships: []
      }
      profiles_public: {
        Row: {
          id: string | null
          joined_on: string | null
          karma: number | null
          username: string | null
          username_lower: string | null
        }
        Insert: {
          id?: string | null
          joined_on?: never
          karma?: number | null
          username?: string | null
          username_lower?: string | null
        }
        Update: {
          id?: string | null
          joined_on?: never
          karma?: number | null
          username?: string | null
          username_lower?: string | null
        }
        Relationships: []
      }
      unparsed_gaps: {
        Row: {
          desktop_hands: number | null
          detected_site: string | null
          distinct_hands: number | null
          first_seen_at: string | null
          guessed_sites: string[] | null
          last_seen_at: string | null
          reason: string | null
          stage: Database["public"]["Enums"]["conversion_stage"] | null
          status: Database["public"]["Enums"]["unparsed_status"] | null
          total_occurrences: number | null
        }
        Relationships: []
      }
    }
    Functions: {
      account_deletion_continue: { Args: { p_user: string }; Returns: string }
      account_deletion_json: {
        Args: { p: Database["public"]["Tables"]["account_deletions"]["Row"] }
        Returns: Json
      }
      account_deletion_mark: {
        Args: { p_error?: string; p_step: string; p_user: string }
        Returns: Json
      }
      account_deletion_state: { Args: { p_user: string }; Returns: Json }
      account_export_charge: { Args: never; Returns: undefined }
      account_export_entry: {
        Args: { p_reader: string; p_section: string }
        Returns: {
          export: string
          export_file: string | null
          export_key: string[] | null
          export_omit: string[]
          export_reader: string | null
          export_section: string | null
          kind: string
          name: string
          note: string
          on_delete: string
          owner_columns: string[]
        }
        SetofOptions: {
          from: "*"
          to: "account_data_inventory"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      account_export_page: {
        Args: {
          p_after: Json
          p_limit: number
          p_reader: string
          p_section: string
        }
        Returns: Json
      }
      account_storage_objects: {
        Args: { p_limit?: number; p_user: string }
        Returns: {
          bucket_id: string
          name: string
        }[]
      }
      add_lesson_cards: { Args: { p_cards: Json }; Returns: Json }
      admin_create_board: {
        Args: { p_description?: string; p_name: string; p_slug: string }
        Returns: string
      }
      admin_feedback: {
        Args: {
          p_kind?: string
          p_limit?: number
          p_offset?: number
          p_status?: string
          p_user?: string
        }
        Returns: {
          app_version: string
          created_at: string
          email: string
          id: string
          images: string[]
          kind: string
          locale: string
          message: string
          page: string
          platform: string
          source: string
          status: string
          total: number
          user_email: string
          user_id: string
          username: string
        }[]
      }
      admin_feedback_counts: { Args: never; Returns: Json }
      admin_feedback_set_status: {
        Args: { p_id: string; p_status: string }
        Returns: undefined
      }
      admin_pro_waitlist: {
        Args: { p_limit?: number; p_offset?: number }
        Returns: {
          created_at: string
          email: string
          id: number
          locale: string
          source: string
          total: number
          user_id: string
          username: string
        }[]
      }
      admin_purge: {
        Args: {
          p_public_id: string
          p_reason?: string
          p_seq?: number
          p_type: string
        }
        Returns: boolean
      }
      admin_set_aof_access: {
        Args: { p_allowed: boolean; p_id: string; p_reason?: string }
        Returns: boolean
      }
      admin_set_board_moderator: {
        Args: { p_board: string; p_on: boolean; p_username: string }
        Returns: boolean
      }
      admin_set_plan: {
        Args: {
          p_id: string
          p_plan: string
          p_reason?: string
          p_until?: string
        }
        Returns: Json
      }
      admin_set_role: {
        Args: {
          p_reason?: string
          p_role: Database["public"]["Enums"]["profile_role"]
          p_username: string
        }
        Returns: string
      }
      admin_set_username: {
        Args: { p_id: string; p_reason?: string; p_username: string }
        Returns: string
      }
      admin_user: { Args: { p_id: string }; Returns: Json }
      admin_users: {
        Args: {
          p_desc?: boolean
          p_limit?: number
          p_offset?: number
          p_search?: string
          p_sort?: string
        }
        Returns: {
          banned: boolean
          created_at: string
          email: string
          email_confirmed: boolean
          feedback: number
          hands: number
          id: string
          last_hand_at: string
          last_sign_in_at: string
          plan: string
          plan_status: string
          posts: number
          role: string
          total: number
          username: string
        }[]
      }
      analysis_best_action: { Args: { p_options: Json }; Returns: string }
      analysis_bomb_hands: {
        Args: {
          p_before_id?: string
          p_before_played?: string
          p_limit?: number
          p_stats_version?: string
        }
        Returns: {
          created_at: string
          hand_key: string
          id: string
          parser_version: string
          phf: Json
          played_at: string
          site: string
          source_filename: string
          standard_text: string
        }[]
      }
      analysis_chosen_action: {
        Args: { p_chosen: number; p_options: Json }
        Returns: string
      }
      analysis_coverage: { Args: { p_version: string }; Returns: Json }
      analysis_filter_of: {
        Args: { p_filters: Json }
        Returns: Database["public"]["CompositeTypes"]["analysis_filter"]
        SetofOptions: {
          from: "*"
          to: "analysis_filter"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      analysis_filter_rows_ok: {
        Args: { q: Database["public"]["CompositeTypes"]["analysis_filter"] }
        Returns: boolean
      }
      analysis_filter_sums_ok: {
        Args: { q: Database["public"]["CompositeTypes"]["analysis_filter"] }
        Returns: boolean
      }
      analysis_grade_rank: { Args: { p_grade: string }; Returns: number }
      analysis_graded_decisions: {
        Args: { p_filters?: Json }
        Returns: {
          action_index: number
          best: string
          ev_loss_bb: number
          ev_loss_pot: number
          grade: string
          hand_id: string
          hero_position: string
          line: string
          ord: number
          played_at: string
          position: string
          pot_type: string
          scenario: string
          score: number
          source: string
          spot_key: string
          street: string
          taken: string
        }[]
      }
      analysis_graded_facets: { Args: { p_version: string }; Returns: Json }
      analysis_hand: {
        Args: { p_hand_id: string; p_version?: string }
        Returns: Json
      }
      analysis_hand_ids: { Args: { p_filters: Json }; Returns: string[] }
      analysis_hand_table_set: { Args: { p_phf: Json }; Returns: string }
      analysis_hands: {
        Args: {
          p_filters?: Json
          p_limit?: number
          p_offset?: number
          p_sort?: string
        }
        Returns: Json
      }
      analysis_is_node: {
        Args: {
          p_chosen: number
          p_facts: Json
          p_grade: string
          p_source: string
          p_street: string
        }
        Returns: boolean
      }
      analysis_key_matches: {
        Args: {
          p_key: string
          p_kind: string
          p_spot_key: string
          p_street: string
        }
        Returns: boolean
      }
      analysis_leak_chart_set: {
        Args: { p_facts: Json; p_source: string }
        Returns: string
      }
      analysis_leak_examples: {
        Args: {
          p_filters?: Json
          p_from?: string
          p_leaks?: Json
          p_limit?: number
          p_to?: string
        }
        Returns: Json
      }
      analysis_leak_hands: {
        Args: {
          p_deviations?: boolean
          p_filters?: Json
          p_keys?: string[]
          p_limit?: number
          p_offset?: number
          p_sort?: string
        }
        Returns: Json
      }
      analysis_leak_hands_scan: {
        Args: {
          p_deviations?: boolean
          p_filters?: Json
          p_keys?: string[]
          p_limit?: number
          p_offset?: number
          p_sort?: string
        }
        Returns: Json
      }
      analysis_leak_pot_of: { Args: { p_pot_type: string }; Returns: string }
      analysis_leak_rows_table_backfill: { Args: never; Returns: number }
      analysis_leak_sample: {
        Args: {
          p_formats: string[]
          p_from: string
          p_owner: string
          p_position: string
          p_pot: string
          p_to: string
          p_version: string
        }
        Returns: Json
      }
      analysis_leak_spot_key: {
        Args: {
          p_action: string
          p_facts: Json
          p_hero_position: string
          p_options: Json
          p_scenario: string
          p_source: string
          p_street: string
        }
        Returns: string
      }
      analysis_leak_summaries_rebuild: {
        Args: { p_owner: string }
        Returns: Json
      }
      analysis_leak_table_of: { Args: { p_set: string }; Returns: string }
      analysis_leaks: { Args: { p_filters?: Json }; Returns: Json }
      analysis_leaks_scan: { Args: { p_filters?: Json }; Returns: Json }
      analysis_month_of: { Args: { p_at: string }; Returns: string }
      analysis_multiway_summary: {
        Args: { p_stats_version?: string; p_version: string }
        Returns: Json
      }
      analysis_overview: { Args: { p_filters?: Json }; Returns: Json }
      analysis_overview_scan: { Args: { p_filters?: Json }; Returns: Json }
      analysis_pot_kind_decisions: {
        Args: { p_kind: string; p_limit?: number; p_version: string }
        Returns: Json
      }
      analysis_public_facts: { Args: { p_facts: Json }; Returns: Json }
      analysis_public_flags: { Args: { p_flags: Json }; Returns: Json }
      analysis_public_options: { Args: { p_options: Json }; Returns: Json }
      analysis_scope: {
        Args: { p_filters?: Json }
        Returns: {
          analysed: number
          analysis_version: string
          approximations: string[]
          created_at: string
          decisions: number
          ev_loss_bb: number | null
          ev_loss_pot: number | null
          flag_count: number
          grade: string | null
          hand_id: string
          hero_seat: number | null
          owner_id: string
          pot_type: string | null
          reason: string | null
          score: number | null
          status: string
          worst_flag: string | null
        }[]
        SetofOptions: {
          from: "*"
          to: "hand_analysis"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      analysis_share_state: {
        Args: { p_id: string; p_surface: string }
        Returns: Json
      }
      analysis_share_target: {
        Args: { p_id: string; p_surface: string }
        Returns: {
          hand_id: string
          owner_id: string
        }[]
      }
      analysis_spot_key: {
        Args: {
          p_best: string
          p_line: string
          p_position: string
          p_scenario: string
          p_street: string
          p_taken: string
        }
        Returns: string
      }
      analysis_street_bit: { Args: { p_street: string }; Returns: number }
      analysis_top_leaks: {
        Args: { p_filters?: Json; p_period?: string }
        Returns: Json
      }
      analysis_trimmed_phf: { Args: { p_phf: Json }; Returns: Json }
      analysis_version_of: { Args: { p_filters: Json }; Returns: string }
      analytics_checker: { Args: { p_filters?: Json }; Returns: Json }
      analytics_checker_examples: {
        Args: {
          p_filters: Json
          p_hand_class?: string
          p_limit?: number
          p_side?: string
          p_size?: string
          p_spot?: string
          p_stat: string
        }
        Returns: Json
      }
      analytics_membership_version_of: {
        Args: { p_filters: Json }
        Returns: string
      }
      analytics_pool: { Args: { p_filters?: Json }; Returns: Json }
      analytics_pool_add: {
        Args: { p_hands: Json; p_owner: string; p_version: string }
        Returns: Json
      }
      analytics_pool_pending: {
        Args: { p_after?: string; p_limit?: number; p_version: string }
        Returns: {
          created_at: string
          hand_key: string
          id: string
          parser_version: string
          phf: Json
          site: string
          source_filename: string
          standard_text: string
        }[]
      }
      analytics_pool_save: {
        Args: { p_hands: Json; p_version: string }
        Returns: Json
      }
      analytics_pool_you: { Args: { p_filter?: Json }; Returns: Json }
      analytics_pot_kind_of: { Args: { p_filters: Json }; Returns: string }
      analytics_rows_pending: {
        Args: {
          p_after?: string
          p_analysis_version: string
          p_limit?: number
          p_membership_version: string
        }
        Returns: {
          created_at: string
          decisions: Json
          hand_key: string
          id: string
          parser_version: string
          phf: Json
          site: string
          source_filename: string
          standard_text: string
        }[]
      }
      analytics_rows_save: { Args: { p_hands: Json }; Returns: Json }
      aof_access_of: {
        Args: { p_owner: string }
        Returns: {
          allowed: boolean
          valid_until: string
        }[]
      }
      aof_fortune_since: {
        Args: { p_after_at?: string; p_after_seq?: number; p_limit?: number }
        Returns: {
          amount: number
          created_at: number
          currency: string
          deleted: boolean
          id: string
          note: string
          seq: number
          stake: string
          synced_at: string
          updated_at: number
          won_at: number
        }[]
      }
      aof_hands_get: {
        Args: { p_keys: string[] }
        Returns: {
          created_at: string
          hand_key: string
          parser_version: string
          phf: Json
          seq: number
          site: string
          source_filename: string
          source_text: string
          standard_text: string
        }[]
      }
      aof_hands_move: {
        Args: { p_limit?: number; p_owner?: string }
        Returns: Json
      }
      aof_hands_put: {
        Args: {
          p_origin?: Database["public"]["Enums"]["hand_origin"]
          p_rows: Json
        }
        Returns: Json
      }
      aof_hands_since: {
        Args: { p_after_seq?: number; p_limit?: number }
        Returns: {
          created_at: string
          hand_key: string
          seq: number
        }[]
      }
      aof_key_of: { Args: { p_key: string }; Returns: string }
      begin_account_deletion: { Args: { p_confirm: string }; Returns: Json }
      billing_account: {
        Args: { p_owner: string }
        Returns: {
          current_period_end: string
          customer_id: string
          plan: string
          plan_status: string
          subscription_id: string
        }[]
      }
      billing_account_plan_state: {
        Args: { p_owner: string }
        Returns: {
          plan: string
          reason: string
          valid_until: string
        }[]
      }
      billing_apply_subscription: {
        Args: {
          p_current_period_end: string
          p_customer_id: string
          p_event_created: string
          p_event_id: string
          p_event_type: string
          p_period: string
          p_plan: string
          p_status: string
          p_subscription_id: string
        }
        Returns: string
      }
      billing_claim: {
        Args: { p_kind: string; p_owner: string }
        Returns: undefined
      }
      billing_consent_set_session: {
        Args: { p_consent: string; p_owner: string; p_session_id: string }
        Returns: boolean
      }
      billing_day_resets_at: { Args: never; Returns: string }
      billing_enforced: { Args: never; Returns: boolean }
      billing_events_prune: { Args: { p_keep?: string }; Returns: number }
      billing_owner_of_customer: {
        Args: { p_customer_id: string }
        Returns: string
      }
      billing_plan_limits: {
        Args: { p_owner: string }
        Returns: {
          daily_flop_cap: number | null
          daily_hand_cap: number | null
          features: string[]
          hand_cap: number | null
          plan: string
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "plan_limits"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      billing_plan_state: {
        Args: { p_owner: string }
        Returns: {
          enforced: boolean
          plan: string
          reason: string
          valid_until: string
        }[]
      }
      billing_record_consent: {
        Args: {
          p_kinds: string[]
          p_locale: string
          p_owner: string
          p_period: string
          p_terms_sha256: string
          p_terms_version: string
          p_text_sha256: string
          p_text_version: string
        }
        Returns: string
      }
      billing_set_customer: {
        Args: { p_customer_id: string; p_owner: string }
        Returns: string
      }
      billing_set_plan: {
        Args: {
          p_current_period_end?: string
          p_customer_id?: string
          p_period?: string
          p_plan: string
          p_status?: string
          p_subscription_id?: string
          p_user: string
        }
        Returns: undefined
      }
      billing_stored_hands: { Args: { p_owner: string }; Returns: number }
      billing_utc_day: { Args: never; Returns: string }
      can_moderate_board: { Args: { p_board_id: string }; Returns: boolean }
      can_moderate_post: { Args: { p_public_id: string }; Returns: boolean }
      claim_desktop_sign_in: { Args: never; Returns: undefined }
      create_comment: {
        Args: {
          p_anchor_action?: number
          p_anchor_seat?: number
          p_anchor_street?: string
          p_body: string
          p_parent_seq?: number
          p_post_public_id: string
        }
        Returns: Json
      }
      create_poll_post: {
        Args: {
          p_board: string
          p_body: string
          p_hide_hero?: boolean
          p_options: string[]
          p_published_hand: string
          p_stop_index: number
          p_title: string
        }
        Returns: Json
      }
      create_post: {
        Args: {
          p_board: string
          p_body?: string
          p_published_hand?: string
          p_title: string
        }
        Returns: Json
      }
      create_share: {
        Args: {
          p_hand_id?: string
          p_phf?: Json
          p_show_names?: boolean
          p_spoilers?: boolean
          p_standard_text?: string
          p_title?: string
        }
        Returns: Json
      }
      delete_all_hands: { Args: { p_confirm: string }; Returns: Json }
      delete_aof_hands_by_key: { Args: { p_keys: string[] }; Returns: Json }
      delete_comment: {
        Args: { p_post_public_id: string; p_seq: number }
        Returns: boolean
      }
      delete_hands: { Args: { p_ids: string[] }; Returns: Json }
      delete_hands_by_key: { Args: { p_keys: string[] }; Returns: Json }
      delete_post: { Args: { p_public_id: string }; Returns: boolean }
      derive_act_as: {
        Args: { p_claims?: string; p_owner: string; p_sub?: string }
        Returns: string[]
      }
      derive_caller: { Args: never; Returns: string }
      derive_claim: {
        Args: { p_limit?: number; p_versions?: Json }
        Returns: {
          analysis_version: string
          created_at: string
          decisions: Json
          hand_id: string
          hand_key: string
          owner_id: string
          parser_version: string
          phf: Json
          reason: string
          site: string
          source_filename: string
          standard_text: string
          villains: boolean
        }[]
      }
      derive_enqueue_backlog: {
        Args: {
          p_after?: string
          p_limit?: number
          p_owner?: string
          p_priority?: number
          p_reason: string
        }
        Returns: Json
      }
      derive_fail: { Args: { p_hands: Json }; Returns: Json }
      derive_pending: { Args: never; Returns: number }
      derive_save: { Args: { p_hands: Json }; Returns: Json }
      derive_villains: { Args: never; Returns: boolean }
      derive_villains_set: { Args: { p_on: boolean }; Returns: Json }
      derive_write: {
        Args: { p_hands: Json; p_owner: string }
        Returns: undefined
      }
      drill_due_by_spot: {
        Args: { p_kind?: string; p_until?: string; p_version: string }
        Returns: Json
      }
      drill_due_by_spot_pots: {
        Args: { p_kind?: string; p_until?: string; p_version: string }
        Returns: Json
      }
      drill_due_by_spot_tables: {
        Args: { p_kind?: string; p_until?: string; p_version: string }
        Returns: Json
      }
      drill_keys_valid: { Args: { p_keys: string[] }; Returns: boolean }
      drill_next: {
        Args: {
          p_ease: number
          p_interval: number
          p_lapses: number
          p_quality: number
          p_reps: number
        }
        Returns: {
          ease: number
          interval_days: number
          lapses: number
          relearn: boolean
          reps: number
        }[]
      }
      drill_quality: { Args: { p_grade: string }; Returns: number }
      drill_queue: {
        Args: {
          p_due_only?: boolean
          p_keys?: string[]
          p_kind?: string
          p_limit?: number
          p_version: string
        }
        Returns: Json
      }
      drill_queue_on_area: {
        Args: {
          p_due_only?: boolean
          p_keys?: string[]
          p_kind?: string
          p_limit?: number
          p_pot: string
          p_table: string
          p_version: string
        }
        Returns: Json
      }
      drill_queue_on_table: {
        Args: {
          p_due_only?: boolean
          p_keys?: string[]
          p_kind?: string
          p_limit?: number
          p_table: string
          p_version: string
        }
        Returns: Json
      }
      drill_summary: {
        Args: { p_kind?: string; p_until?: string; p_version: string }
        Returns: Json
      }
      edit_comment: {
        Args: { p_body: string; p_post_public_id: string; p_seq: number }
        Returns: boolean
      }
      edit_post: {
        Args: { p_body: string; p_public_id: string; p_title: string }
        Returns: Json
      }
      enforce_rate_limit: {
        Args: {
          p_bucket: string
          p_cost: number
          p_limit: number
          p_window: string
        }
        Returns: undefined
      }
      entitlement_gates_apply: { Args: never; Returns: number }
      erase_account_content: { Args: { p_user: string }; Returns: Json }
      erase_account_hands: {
        Args: { p_limit?: number; p_user: string }
        Returns: number
      }
      export_my_hands: {
        Args: { p_after?: Json; p_derived?: boolean; p_limit?: number }
        Returns: Json
      }
      export_my_manifest: { Args: never; Returns: Json }
      export_my_profile: { Args: never; Returns: Json }
      export_my_rows: {
        Args: { p_after?: Json; p_limit?: number; p_section: string }
        Returns: Json
      }
      export_my_sealed: {
        Args: { p_after?: Json; p_limit?: number; p_section: string }
        Returns: Json
      }
      fan_out_comment_notifications: {
        Args: { p_comment_id: string }
        Returns: number
      }
      field_key_of: {
        Args: {
          p_big_blind: number
          p_currency: string
          p_format: string
          p_limit: string
          p_max_seats: number
          p_player_count: number
          p_site: string
          p_variant: string
        }
        Returns: string
      }
      filter_formats: { Args: { p_filters: Json }; Returns: string[] }
      forum_author_hidden: { Args: { p_author: string }; Returns: boolean }
      forum_best_rank: {
        Args: { p_down: number; p_up: number }
        Returns: number
      }
      forum_board_counts: { Args: never; Returns: Json }
      forum_controversy: {
        Args: { p_down: number; p_up: number }
        Returns: number
      }
      forum_feed: {
        Args: {
          p_after?: string
          p_board?: string
          p_kind?: string
          p_limit?: number
          p_sort?: string
          p_unanswered?: boolean
        }
        Returns: Json
      }
      forum_fingerprint: { Args: { p_body: string }; Returns: string }
      forum_hot_rank: {
        Args: { p_created_at: string; p_score: number }
        Returns: number
      }
      forum_path_segment: { Args: { p_seq: number }; Returns: string }
      forum_post_is_poll: { Args: { p_post: string }; Returns: boolean }
      forum_post_json: {
        Args: { p: Database["public"]["Tables"]["posts"]["Row"] }
        Returns: Json
      }
      forum_recount_comment: {
        Args: { p_comment_id: string }
        Returns: undefined
      }
      forum_recount_karma: { Args: { p_user: string }; Returns: undefined }
      forum_recount_post: { Args: { p_post_id: string }; Returns: undefined }
      forum_slugify: { Args: { p_text: string }; Returns: string }
      forum_spam_verdict: {
        Args: { p_body: string; p_kind: string; p_uid: string }
        Returns: string
      }
      fx_money: {
        Args: {
          p_currency: string
          p_day: string
          p_minor: number
          p_target: string
          p_target_minor: number
          p_value: number
        }
        Returns: number
      }
      fx_parse_csv: {
        Args: { p_body: string; p_currency: string }
        Returns: {
          day: string
          per_eur_micro: number
        }[]
      }
      fx_per_eur: {
        Args: { p_currency: string; p_day: string }
        Returns: number
      }
      fx_rates_collect: { Args: never; Returns: number }
      fx_rates_request: { Args: never; Returns: number }
      game_kind_formats: { Args: { p_kind: string }; Returns: string[] }
      generate_share_slug: { Args: { p_length?: number }; Returns: string }
      get_hand: { Args: { p_id: string }; Returns: Json }
      get_post: { Args: { p_public_id: string }; Returns: Json }
      get_post_comments: {
        Args: { p_public_id: string; p_sort?: string }
        Returns: Json
      }
      get_revisions: {
        Args: { p_post_public_id: string; p_seq?: number }
        Returns: Json
      }
      hand_annotation: { Args: { p_hand_id: string }; Returns: Json }
      hand_annotations_since: {
        Args: { p_after_at?: string; p_after_seq?: number; p_limit?: number }
        Returns: {
          deleted: boolean
          hand_key: string
          kind: string
          note: string
          seq: number
          synced_at: string
          tag: string
          updated_at: number
        }[]
      }
      hand_delete_owned: {
        Args: { p_ids: string[]; p_owner: string }
        Returns: {
          hand_key: string
          id: string
        }[]
      }
      hand_facts_missing: { Args: { p_facts_version: string }; Returns: number }
      hand_phf_matches: {
        Args: {
          p_hand: Database["public"]["Tables"]["hands"]["Row"]
          p_phf: Json
        }
        Returns: boolean
      }
      hand_row_from_phf: {
        Args: { p_phf: Json }
        Returns: {
          ante: number | null
          big_blind: number | null
          board_cards: string[]
          created_at: string
          currency: string
          currency_minor_units: number
          currency_symbol: string | null
          fast_fold: string | null
          field_key: string | null
          game_format: Database["public"]["Enums"]["game_format"]
          hand_key: string
          hero_cards: string[]
          hero_hand_class: string | null
          hero_name: string | null
          hero_position: string | null
          hero_profit: number | null
          hero_seat: number | null
          id: string
          limit_type: string | null
          max_seats: number | null
          origin: Database["public"]["Enums"]["hand_origin"]
          owner_id: string
          parser_version: string | null
          phf: Json | null
          played_at: string | null
          player_count: number | null
          player_names: string[]
          player_positions: string[]
          rake: number | null
          schema_version: string
          showdown_positions: string[]
          site: string
          site_anonymization: Database["public"]["Enums"]["site_anonymization"]
          site_hand_id: string | null
          small_blind: number | null
          source_filename: string | null
          source_text: string | null
          stakes_label: string | null
          standard_text: string | null
          street_reached: string | null
          table_name: string | null
          table_set: string | null
          total_pot: number | null
          tournament_id: string | null
          variant: string | null
          went_to_showdown: boolean
          winner_positions: string[]
          winners: string[]
        }
        SetofOptions: {
          from: "*"
          to: "hands"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      hand_row_problem: {
        Args: { r: Database["public"]["Tables"]["hands"]["Row"] }
        Returns: string
      }
      hand_stats_charge_budget: {
        Args: { p_owner: string; p_rows: number }
        Returns: undefined
      }
      hand_tag_normalize: { Args: { p_tag: string }; Returns: string }
      hand_tombstones_since: {
        Args: { p_after_at?: string; p_after_seq?: number; p_limit?: number }
        Returns: {
          all_before: string
          deleted_at: string
          hand_id: string
          hand_key: string
          seq: number
        }[]
      }
      hand_wipe_continue: {
        Args: { p_owner: string; p_rebuild?: boolean; p_until: string }
        Returns: Json
      }
      hand_wipe_finish: { Args: { p_owner: string }; Returns: undefined }
      hands_field_key_backfill: {
        Args: { p_after?: string; p_limit?: number }
        Returns: Json
      }
      hands_needing_analysis: {
        Args: { p_after?: string; p_limit?: number; p_version: string }
        Returns: {
          created_at: string
          hand_key: string
          id: string
          parser_version: string
          phf: Json
          site: string
          source_filename: string
          standard_text: string
        }[]
      }
      hands_needing_analysis_recent: {
        Args: {
          p_before_id?: string
          p_before_played?: string
          p_limit?: number
          p_version: string
        }
        Returns: {
          created_at: string
          hand_key: string
          id: string
          parser_version: string
          phf: Json
          played_at: string
          site: string
          source_filename: string
          standard_text: string
        }[]
      }
      hands_needing_analysis_recent_scan: {
        Args: {
          p_before_id?: string
          p_before_played?: string
          p_limit?: number
          p_version: string
        }
        Returns: {
          created_at: string
          hand_key: string
          id: string
          parser_version: string
          phf: Json
          played_at: string
          site: string
          source_filename: string
          standard_text: string
        }[]
      }
      hands_needing_stats: {
        Args: {
          p_after?: string
          p_ev_version?: string
          p_facts_version?: string
          p_limit?: number
          p_version: string
          p_villains?: boolean
        }
        Returns: {
          created_at: string
          hand_key: string
          id: string
          parser_version: string
          phf: Json
          site: string
          source_filename: string
          standard_text: string
        }[]
      }
      hands_since: {
        Args: {
          p_after_created?: string
          p_after_id?: string
          p_limit?: number
        }
        Returns: {
          created_at: string
          hand_key: string
          id: string
          origin: Database["public"]["Enums"]["hand_origin"]
        }[]
      }
      hands_store_text: { Args: { p_rows: Json }; Returns: Json }
      has_aof_access: { Args: never; Returns: boolean }
      has_entitlement: {
        Args: { p_feature: string; p_owner: string }
        Returns: boolean
      }
      has_my_entitlement: { Args: { p_feature: string }; Returns: boolean }
      hero_opp_mix_backfill: {
        Args: { p_after?: string; p_limit?: number }
        Returns: Json
      }
      hero_opp_mix_of: {
        Args: {
          p_hand: string
          p_owner: string
          p_site: string
          p_version: string
        }
        Returns: string
      }
      hero_opp_mix_retag_hands: {
        Args: { p_hands: string[]; p_owner: string; p_version?: string }
        Returns: number
      }
      ingest_hands: { Args: { p_rows: Json; p_source: string }; Returns: Json }
      is_admin: { Args: never; Returns: boolean }
      is_board_moderator: { Args: { p_board_id: string }; Returns: boolean }
      is_card_array: { Args: { p_cards: string[] }; Returns: boolean }
      is_moderator: { Args: never; Returns: boolean }
      is_position_array: { Args: { p_positions: string[] }; Returns: boolean }
      join_pro_waitlist: {
        Args: { p_email: string; p_locale?: string; p_source: string }
        Returns: Json
      }
      library_act_sql: { Args: { p_name: string }; Returns: string }
      library_annotation_where: { Args: { p_filter: Json }; Returns: string }
      library_beyond_rollups: { Args: { p_filter: Json }; Returns: boolean }
      library_builder_ids: { Args: { p_filter: Json }; Returns: string[] }
      library_builder_where: { Args: { p_filter: Json }; Returns: string }
      library_count: { Args: never; Returns: number }
      library_counts_rebuild: { Args: { p_owner: string }; Returns: Json }
      library_facets: { Args: { p_filter?: Json }; Returns: Json }
      library_list: {
        Args: { p_filter: Json; p_key: string }
        Returns: string[]
      }
      library_number: {
        Args: { p_filter: Json; p_key: string }
        Returns: string
      }
      library_page: {
        Args: { p_after?: Json; p_filter?: Json; p_limit?: number }
        Returns: Json
      }
      library_result: { Args: { p_profit: number }; Returns: string }
      library_rows: {
        Args: { p_filter: Json }
        Returns: {
          all_in: boolean
          anonymization: string
          big_blind: number
          currency: string
          currency_symbol: string
          ev_net: number
          ev_net_bb_milli: number
          format: string
          hero_profit: number
          id: string
          limit_type: string
          m_all_in: boolean
          m_anon: boolean
          m_format: boolean
          m_limit: boolean
          m_position: boolean
          m_pot_type: boolean
          m_result: boolean
          m_site: boolean
          m_size: boolean
          m_stack: boolean
          m_stake: boolean
          m_variant: boolean
          minor_units: number
          net_bb_milli: number
          played_at: string
          position: string
          pot_type: string
          result: string
          site: string
          size: string
          small_blind: number
          stack: string
          stake: string
          total_pot: number
          variant: string
        }[]
      }
      library_size: {
        Args: { p_max_seats: number; p_players: number }
        Returns: string
      }
      library_stack: { Args: { p_tenths: number }; Returns: string }
      library_stake: {
        Args: {
          p_big_blind: number
          p_currency: string
          p_format: Database["public"]["Enums"]["game_format"]
        }
        Returns: string
      }
      library_table_names: { Args: { p_table: string }; Returns: string[] }
      library_where: { Args: { p_filter: Json }; Returns: string }
      mark_hands: {
        Args: { p_hand_ids: string[]; p_on: boolean; p_tag: string }
        Returns: number
      }
      mark_notifications_read: { Args: { p_ids?: number[] }; Returns: number }
      mod_ban: {
        Args: { p_days: number; p_reason: string; p_username: string }
        Returns: Json
      }
      mod_edit_post_title: {
        Args: { p_public_id: string; p_reason?: string; p_title: string }
        Returns: Json
      }
      mod_post_for_update: {
        Args: { p_public_id: string }
        Returns: {
          author_id: string | null
          board_id: string
          body: string
          body_fingerprint: string | null
          comment_count: number
          controversy: number | null
          created_at: string
          deleted_at: string | null
          downvotes: number
          edited_at: string | null
          hot_rank: number | null
          id: string
          is_locked: boolean
          is_pinned: boolean
          kind: string
          lang: unknown
          last_comment_seq: number
          public_id: string
          published_hand_id: string | null
          score: number
          search_tsv: unknown
          slug: string | null
          status: string
          title: string
          upvotes: number
        }
        SetofOptions: {
          from: "*"
          to: "posts"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      mod_queue: {
        Args: { p_limit?: number; p_status?: string }
        Returns: Json
      }
      mod_resolve_report: {
        Args: { p_id: number; p_note?: string; p_status: string }
        Returns: boolean
      }
      mod_set_comment_status: {
        Args: {
          p_post_public_id: string
          p_reason?: string
          p_seq: number
          p_status: string
        }
        Returns: string
      }
      mod_set_post_flags: {
        Args: {
          p_locked?: boolean
          p_pinned?: boolean
          p_public_id: string
          p_reason?: string
        }
        Returns: Json
      }
      mod_set_post_status: {
        Args: { p_public_id: string; p_reason?: string; p_status: string }
        Returns: string
      }
      mod_set_published_hand_status: {
        Args: { p_public_id: string; p_reason?: string; p_status: string }
        Returns: string
      }
      mod_shadowban: {
        Args: { p_on: boolean; p_reason?: string; p_username: string }
        Returns: boolean
      }
      mod_spam_queue: { Args: { p_limit?: number }; Returns: Json }
      mod_unban: {
        Args: { p_reason?: string; p_username: string }
        Returns: boolean
      }
      mod_user: { Args: { p_username: string }; Returns: Json }
      mod_vote_overlap_for: { Args: { p_username: string }; Returns: Json }
      move_gg_cash_hands: { Args: { p_owner?: string }; Returns: number }
      my_account_deletion: { Args: never; Returns: Json }
      my_comment_votes: { Args: { p_post_public_id: string }; Returns: Json }
      my_entitlements: { Args: never; Returns: Json }
      my_notifications: {
        Args: { p_before?: number; p_limit?: number }
        Returns: Json
      }
      my_player_notes: { Args: { p_site?: string }; Returns: Json }
      my_post_state: { Args: { p_public_id: string }; Returns: Json }
      my_post_votes: { Args: { p_public_ids: string[] }; Returns: Json }
      my_pro_waitlist: { Args: never; Returns: Json }
      my_profile: { Args: never; Returns: Json }
      my_published_hand_ids: { Args: { p_hand_ids: string[] }; Returns: Json }
      my_saved_posts: {
        Args: { p_before?: string; p_limit?: number }
        Returns: Json
      }
      normalize_cards: { Args: { p_cards: string[] }; Returns: string[] }
      normalize_positions: {
        Args: { p_positions: string[] }
        Returns: string[]
      }
      opp_mix_retag: {
        Args: { p_budget_ms?: number; p_owner?: string; p_page?: number }
        Returns: Json
      }
      phf_format_amount: {
        Args: {
          p_amount: number
          p_decimals: string
          p_minor: number
          p_symbol: string
        }
        Returns: string
      }
      phf_hand_class: { Args: { p_cards: string[] }; Returns: string }
      phf_is_scrubbed: { Args: { p_phf: Json }; Returns: boolean }
      phf_js_whitespace: { Args: never; Returns: string }
      phf_redact_private: { Args: { p_phf: Json }; Returns: Json }
      phf_replace_names: {
        Args: { p_map: Json; p_text: string }
        Returns: string
      }
      phf_site_anonymization: {
        Args: { p_phf: Json }
        Returns: Database["public"]["Enums"]["site_anonymization"]
      }
      phf_text_array: { Args: { p_value: Json }; Returns: string[] }
      player_kind_of: {
        Args: { p_n: number; p_pfr: number; p_vpip: number }
        Returns: string
      }
      player_profile: {
        Args: {
          p_kind?: string
          p_player: string
          p_site: string
          p_stats_version?: string
        }
        Returns: Json
      }
      player_sites: { Args: { p_stats_version?: string }; Returns: Json }
      player_types_refresh: { Args: { p_keys: Json }; Returns: undefined }
      players_list: { Args: { p_query?: Json }; Returns: Json }
      poll_hides_answer: { Args: { p_post: string }; Returns: boolean }
      poll_phf: {
        Args: { p_hide_hero: boolean; p_phf: Json; p_stop: number }
        Returns: Json
      }
      poll_post_of_hand: { Args: { p_public_id: string }; Returns: Json }
      poll_public: { Args: { p_post: string }; Returns: Json }
      pool_lock: { Args: { p_owners: string[] }; Returns: undefined }
      pool_rollups_rebuild: { Args: { p_owner: string }; Returns: undefined }
      post_status: { Args: { p_public_id: string }; Returns: string }
      posting_block_reason: { Args: { p_uid: string }; Returns: string }
      preflop_chart_examples: {
        Args: {
          p_action: string
          p_class: number
          p_format: string
          p_key: string
          p_limit?: number
          p_max_bb: number
          p_min_bb: number
          p_period: string
          p_table_size: number
          p_version: string
        }
        Returns: Json
      }
      preflop_chart_key_ok: {
        Args: { p_key: string; p_table_size: number }
        Returns: boolean
      }
      preflop_chart_node_key: {
        Args: { p_line: string; p_set: string }
        Returns: string
      }
      preflop_chart_nodes_problem: {
        Args: { p_nodes: Json; p_table_size: number }
        Returns: string
      }
      preflop_chart_played: {
        Args: {
          p_format: string
          p_max_bb: number
          p_min_bb: number
          p_period: string
          p_table_size: number
          p_version: string
        }
        Returns: Json
      }
      preflop_chart_review_hands: {
        Args: { p_filter: Json; p_hand_ids: string[] }
        Returns: Json
      }
      preflop_chart_seats: { Args: { p_table_size: number }; Returns: string[] }
      preflop_chart_session: {
        Args: { p_filter: Json; p_from: string; p_to: string }
        Returns: Json
      }
      preflop_chart_set_table: { Args: { p_set: string }; Returns: number }
      preflop_chart_window: {
        Args: { p_owner: string; p_period: string; p_version: string }
        Returns: string
      }
      preflop_class_index: { Args: { p_class: string }; Returns: number }
      preflop_decision_fields: {
        Args: {
          p_action: string
          p_facts: Json
          p_source: string
          p_street: string
        }
        Returns: {
          depth_band: number
          hand_class: number
          node_key: string
          played_action: string
          table_size: number
        }[]
      }
      preflop_decision_rows_rebuild: {
        Args: { p_owner: string }
        Returns: Json
      }
      provisional_username: { Args: never; Returns: string }
      prune_hand_analysis: {
        Args: { p_keep_version: string; p_limit?: number }
        Returns: Json
      }
      prune_hand_stats: {
        Args: { p_keep_version: string; p_limit?: number }
        Returns: Json
      }
      prune_villain_stats: { Args: { p_limit?: number }; Returns: Json }
      publish_hand: {
        Args: {
          p_hand_id: string
          p_mode?: Database["public"]["Enums"]["publish_mode"]
          p_phf?: Json
          p_title?: string
        }
        Returns: Json
      }
      published_hand_status: { Args: { p_public_id: string }; Returns: string }
      published_hands_by_author: {
        Args: { p_before?: string; p_limit?: number; p_username: string }
        Returns: Json
      }
      purge_account_deletions: { Args: never; Returns: number }
      put_aof_fortune: { Args: { p_rows: Json }; Returns: Json }
      put_hand_annotations: { Args: { p_rows: Json }; Returns: Json }
      put_hud_layouts: { Args: { p_rows: Json }; Returns: Json }
      put_saved_filters: { Args: { p_rows: Json }; Returns: Json }
      rail_stack_bucket: {
        Args: { p_scheme: string; p_tenths: number }
        Returns: string
      }
      read_poll: { Args: { p_post: string }; Returns: Json }
      read_published_hand: { Args: { p_public_id: string }; Returns: Json }
      read_share: { Args: { p_slug: string }; Returns: Json }
      read_shared_analysis: {
        Args: { p_id: string; p_surface: string; p_version: string }
        Returns: Json
      }
      record_conversion_failures: { Args: { p_failures: Json }; Returns: Json }
      record_lesson_results: { Args: { p_rows: Json }; Returns: Json }
      record_share_view: { Args: { p_slug: string }; Returns: boolean }
      record_trainer_results: { Args: { p_rows: Json }; Returns: Json }
      record_trainer_session_answers: {
        Args: { p_rows: Json; p_session: string }
        Returns: Json
      }
      recount_forum_counters: { Args: never; Returns: Json }
      recount_forum_karma: { Args: never; Returns: number }
      refresh_report_summaries: { Args: never; Returns: Json }
      register_hand_source: {
        Args: {
          p_device_id: string
          p_device_name?: string
          p_label?: string
          p_local_id: string
          p_site?: string
        }
        Returns: string
      }
      register_web_hand_source: { Args: never; Returns: string }
      report_content: {
        Args: {
          p_details?: string
          p_public_id?: string
          p_reason?: string
          p_seq?: number
          p_subject_type: string
          p_username?: string
        }
        Returns: Json
      }
      report_facets: { Args: { p_filter?: Json }; Returns: Json }
      report_fx: {
        Args: { p_filter?: Json }
        Returns: {
          currency: string
          minor_units: number
        }[]
      }
      report_graph: {
        Args: { p_filter?: Json; p_points?: number }
        Returns: Json
      }
      report_hand_ids: { Args: { p_filter: Json }; Returns: string[] }
      report_open: { Args: { p_filter?: Json }; Returns: Json }
      report_sessions: {
        Args: { p_filter?: Json; p_gap_minutes?: number }
        Returns: Json
      }
      report_situations: { Args: { p_filter?: Json }; Returns: Json }
      report_summaries_rebuild: { Args: { p_owner: string }; Returns: Json }
      require_entitlement: { Args: { p_feature: string }; Returns: undefined }
      resolve_share: { Args: { p_slug: string }; Returns: Json }
      resolve_username: { Args: { p_username: string }; Returns: Json }
      review_drill: {
        Args: {
          p_chosen: number
          p_ev_loss_bb: number
          p_grade: string
          p_item: string
        }
        Returns: Json
      }
      review_lesson_card: {
        Args: { p_card: string; p_grade: string }
        Returns: Json
      }
      save_hand_analysis: { Args: { p_rows: Json }; Returns: Json }
      save_hand_ev: { Args: { p_rows: Json }; Returns: Json }
      save_hand_facts: { Args: { p_rows: Json }; Returns: Json }
      save_hand_stats: { Args: { p_rows: Json }; Returns: Json }
      save_hands: { Args: { p_hands: Json }; Returns: Json }
      save_post: {
        Args: { p_public_id: string; p_saved?: boolean }
        Returns: boolean
      }
      save_study_plan: {
        Args: {
          p_analysis_version: string
          p_baseline: Json
          p_focus: Json
          p_kind: string
          p_tasks: Json
          p_week_start: string
        }
        Returns: Json
      }
      save_trainer_session: {
        Args: {
          p_archived?: boolean
          p_id: string
          p_name: string
          p_settings: Json
        }
        Returns: Json
      }
      saved_filters_since: {
        Args: { p_after_at?: string; p_after_seq?: number; p_limit?: number }
        Returns: {
          deleted: boolean
          filter: Json
          id: string
          name: string
          screen: string
          seq: number
          synced_at: string
          updated_at: number
        }[]
      }
      scrub_phf: {
        Args: {
          p_mode?: Database["public"]["Enums"]["publish_mode"]
          p_phf: Json
        }
        Returns: Json
      }
      search_forum: {
        Args: { p_limit?: number; p_query: string }
        Returns: Json
      }
      search_hands: {
        Args: { p_filters?: Json; p_limit?: number; p_offset?: number }
        Returns: Json
      }
      session_authenticated_at: { Args: never; Returns: string }
      session_review: {
        Args: {
          p_at?: string
          p_filter?: Json
          p_gap_minutes?: number
          p_limit?: number
        }
        Returns: Json
      }
      set_analysis_share: {
        Args: { p_id: string; p_shared: boolean; p_surface: string }
        Returns: Json
      }
      set_hand_note: {
        Args: { p_hand_id: string; p_note: string }
        Returns: Json
      }
      set_player_note: {
        Args: {
          p_note: string
          p_player: string
          p_site: string
          p_tags?: string[]
        }
        Returns: Json
      }
      set_share_names: {
        Args: { p_show: boolean; p_slug: string }
        Returns: Json
      }
      set_study_task: {
        Args: { p_done: boolean; p_task: string }
        Returns: Json
      }
      set_thread_subscription: {
        Args: { p_level: string; p_public_id: string }
        Returns: string
      }
      set_username: { Args: { p_username: string }; Returns: Json }
      share_anonymised_phf: { Args: { p_phf: Json }; Returns: Json }
      share_names_state: { Args: { p_slug: string }; Returns: Json }
      solver_flop_key: { Args: { p_flop: string }; Returns: string }
      solver_flops_of: { Args: { p_owner: string }; Returns: string[] }
      solver_flops_today: { Args: never; Returns: Json }
      solver_open_flop: { Args: { p_flop: string }; Returns: Json }
      stats_coverage: { Args: { p_version: string }; Returns: Json }
      stats_empty_graph: { Args: { p_version: string }; Returns: Json }
      stats_ev_missing: {
        Args: { p_ev_version: string; p_version: string }
        Returns: number
      }
      stats_opponents: {
        Args: { p_filters?: Json; p_limit?: number; p_search?: string }
        Returns: Json
      }
      study_plan: {
        Args: { p_from?: string; p_week_start: string }
        Returns: Json
      }
      study_week: { Args: never; Returns: string }
      study_week_valid: { Args: { p_week_start: string }; Returns: boolean }
      sweep_rate_limits: { Args: never; Returns: number }
      sync_drill_items: {
        Args: { p_min_grade?: string; p_version: string }
        Returns: Json
      }
      tournament_settings_problem: {
        Args: { p_settings: Json }
        Returns: string
      }
      trainer_session_list: { Args: { p_today_from?: string }; Returns: Json }
      trainer_summary: { Args: { p_days?: number }; Returns: Json }
      unparsed_consent_instant: { Args: { p_value: string }; Returns: string }
      unparsed_summary: { Args: { p_limit?: number }; Returns: Json }
      unpublish_hand: { Args: { p_public_id: string }; Returns: boolean }
      unread_notification_count: { Args: never; Returns: number }
      username_fold: { Args: { p_name: string }; Returns: string }
      username_shape_problem: { Args: { p_name: string }; Returns: string }
      villain_counters: {
        Args: { p_filters?: Json; p_players: Json }
        Returns: {
          hands: number
          pfr: number
          player: string
          site: string
          vpip: number
          vpip_opp: number
        }[]
      }
      vote_comment: {
        Args: { p_post_public_id: string; p_seq: number; p_value: number }
        Returns: Json
      }
      vote_poll: {
        Args: { p_choice: string; p_post: string; p_size_pct?: number }
        Returns: Json
      }
      vote_post: {
        Args: { p_public_id: string; p_value: number }
        Returns: Json
      }
      vote_weight: { Args: { p_uid: string }; Returns: number }
    }
    Enums: {
      conversion_stage: "split" | "detect" | "parse" | "validate" | "serialize"
      game_format: "cash" | "tournament" | "sng" | "spin"
      hand_origin: "web" | "desktop" | "upload"
      hand_source_kind: "folder" | "web"
      profile_role: "member" | "moderator" | "admin"
      publish_mode: "pseudonyms" | "positions" | "as-imported"
      site_anonymization: "none" | "positional" | "opaque-id"
      unparsed_origin: "web" | "desktop"
      unparsed_status: "new" | "triaged" | "parser-written" | "wontfix"
    }
    CompositeTypes: {
      analysis_filter: {
        version: string | null
        from_at: string | null
        to_at: string | null
        site: string | null
        format: string | null
        currency: string | null
        big_blind: number | null
        position: string | null
        pot_type: string | null
        status: string | null
        flagged: boolean | null
        grade: string | null
        min_grade: string | null
        street: string | null
        flag: string | null
        formats: string[] | null
        hands: string[] | null
      }
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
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
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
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
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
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
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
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
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      conversion_stage: ["split", "detect", "parse", "validate", "serialize"],
      game_format: ["cash", "tournament", "sng", "spin"],
      hand_origin: ["web", "desktop", "upload"],
      hand_source_kind: ["folder", "web"],
      profile_role: ["member", "moderator", "admin"],
      publish_mode: ["pseudonyms", "positions", "as-imported"],
      site_anonymization: ["none", "positional", "opaque-id"],
      unparsed_origin: ["web", "desktop"],
      unparsed_status: ["new", "triaged", "parser-written", "wontfix"],
    },
  },
} as const

