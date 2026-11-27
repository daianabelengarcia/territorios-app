import React, { useMemo, useState } from 'react';
import {
  Modal, View, Text, TextInput, TouchableOpacity, FlatList, StyleSheet, Platform,
  KeyboardAvoidingView,
} from 'react-native';
import { GeoItem, normalizar } from '../data/territorioGeo';

interface Props {
  title: string;              // título de la ventana de búsqueda
  placeholder: string;        // texto cuando no hay nada elegido
  options: GeoItem[];         // [id, nombre]
  value: GeoItem | null;
  onChange: (item: GeoItem | null) => void;
  disabled?: boolean;
  disabledText?: string;      // texto cuando está deshabilitado
}

const C = {
  primary: '#003366',
  secondary: '#0055A5',
  white: '#FFFFFF',
  text: '#1A2C45',
  muted: '#6B87A8',
  border: '#C8D8EA',
  inputBg: '#F0F4FA',
};

/** Selector con búsqueda (modal + filtro + lista). Funciona en Android, iOS y web. */
export default function SearchableSelect({
  title, placeholder, options, value, onChange, disabled, disabledText,
}: Props) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const q = normalizar(query);
    if (!q) return options;
    return options.filter(o => normalizar(o[1]).includes(q));
  }, [options, query]);

  function abrir() {
    if (disabled) return;
    setQuery('');
    setOpen(true);
  }

  function elegir(item: GeoItem) {
    onChange(item);
    setOpen(false);
  }

  return (
    <>
      <View style={[styles.field, disabled && styles.fieldDisabled]}>
        <TouchableOpacity style={styles.fieldTouch} onPress={abrir} disabled={disabled} activeOpacity={0.7}>
          <Text
            style={[styles.fieldText, !value && styles.placeholder]}
            numberOfLines={1}
          >
            {value ? value[1] : (disabled && disabledText ? disabledText : placeholder)}
          </Text>
          {!value && !disabled && <Text style={styles.caret}>▾</Text>}
        </TouchableOpacity>
        {value && !disabled && (
          <TouchableOpacity style={styles.clearBtn} onPress={() => onChange(null)} hitSlop={8}>
            <Text style={styles.clearBtnText}>✕</Text>
          </TouchableOpacity>
        )}
      </View>

      <Modal visible={open} transparent animationType="slide" onRequestClose={() => setOpen(false)}>
        <KeyboardAvoidingView
          style={styles.overlay}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <TouchableOpacity style={styles.backdrop} activeOpacity={1} onPress={() => setOpen(false)} />
          <View style={styles.sheet}>
            <View style={styles.header}>
              <Text style={styles.title} numberOfLines={1}>{title}</Text>
              <TouchableOpacity style={styles.closeBtn} onPress={() => setOpen(false)}>
                <Text style={styles.closeBtnText}>✕</Text>
              </TouchableOpacity>
            </View>
            <TextInput
              style={styles.search}
              value={query}
              onChangeText={setQuery}
              placeholder="Buscar…"
              placeholderTextColor={C.muted}
              autoFocus={Platform.OS === 'web'}
              autoCorrect={false}
              autoCapitalize="none"
            />
            <FlatList
              data={filtered}
              keyExtractor={item => item[0]}
              keyboardShouldPersistTaps="handled"
              initialNumToRender={30}
              style={styles.list}
              renderItem={({ item }) => {
                const active = value?.[0] === item[0];
                return (
                  <TouchableOpacity
                    style={[styles.option, active && styles.optionActive]}
                    onPress={() => elegir(item)}
                  >
                    <Text style={[styles.optionText, active && styles.optionTextActive]}>{item[1]}</Text>
                  </TouchableOpacity>
                );
              }}
              ListEmptyComponent={<Text style={styles.empty}>Sin resultados</Text>}
            />
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  field: {
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: C.inputBg,
    borderWidth: 1.5, borderColor: C.border, borderRadius: 10,
  },
  fieldDisabled: { opacity: 0.55 },
  fieldTouch: {
    flex: 1, flexDirection: 'row', alignItems: 'center',
    paddingHorizontal: 14, paddingVertical: 12,
  },
  fieldText: { flex: 1, fontSize: 15, color: C.text },
  placeholder: { color: C.muted },
  caret: { fontSize: 14, color: C.muted, marginLeft: 8 },
  clearBtn: {
    width: 26, height: 26, borderRadius: 13, marginRight: 10,
    backgroundColor: '#E1E9F4', alignItems: 'center', justifyContent: 'center',
  },
  clearBtnText: { fontSize: 11, color: C.muted, fontWeight: '700' },

  overlay: { flex: 1, justifyContent: 'flex-end' },
  backdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(0,20,50,0.5)' },
  sheet: {
    backgroundColor: C.white,
    borderTopLeftRadius: 24, borderTopRightRadius: 24,
    height: '80%',
    paddingTop: 16,
    paddingBottom: Platform.OS === 'ios' ? 24 : 8,
  },
  header: {
    flexDirection: 'row', alignItems: 'center',
    paddingHorizontal: 16, paddingBottom: 12, gap: 8,
  },
  title: { flex: 1, fontSize: 17, fontWeight: '800', color: C.primary },
  closeBtn: {
    width: 30, height: 30, borderRadius: 15,
    backgroundColor: '#EEF2F8', alignItems: 'center', justifyContent: 'center',
  },
  closeBtnText: { fontSize: 13, color: C.muted, fontWeight: '600' },
  search: {
    marginHorizontal: 16, marginBottom: 8,
    backgroundColor: C.inputBg,
    borderWidth: 1.5, borderColor: C.border, borderRadius: 10,
    paddingHorizontal: 14, paddingVertical: 10,
    fontSize: 15, color: C.text,
  },
  list: { flex: 1 },
  option: {
    paddingHorizontal: 20, paddingVertical: 13,
    borderBottomWidth: 1, borderBottomColor: '#EEF2F8',
  },
  optionActive: { backgroundColor: '#E3F2FD' },
  optionText: { fontSize: 15, color: C.text },
  optionTextActive: { color: C.secondary, fontWeight: '700' },
  empty: { textAlign: 'center', color: C.muted, padding: 24, fontSize: 14 },
});
