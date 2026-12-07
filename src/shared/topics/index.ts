// The ten topics, fixed and in the order of the list. «Otros» is the default.

export const TOPICS = [
  { id: 'legal', label: 'Legal' },
  { id: 'money', label: 'Dinero' },
  { id: 'health', label: 'Salud' },
  { id: 'pets', label: 'Mascotas' },
  { id: 'selling', label: 'Ventas' },
  { id: 'shipping', label: 'Envíos' },
  { id: 'travel', label: 'Viaje' },
  { id: 'home', label: 'Casa' },
  { id: 'shopping', label: 'Compras' },
  { id: 'other', label: 'Otros' },
] as const

export type TopicId = (typeof TOPICS)[number]['id']

export const TOPIC_IDS: readonly TopicId[] = TOPICS.map((topic) => topic.id)

export const DEFAULT_TOPIC: TopicId = 'other'

export function isTopicId(value: unknown): value is TopicId {
  return typeof value === 'string' && (TOPIC_IDS as readonly string[]).includes(value)
}

export function topicLabel(id: TopicId): string {
  return TOPICS.find((topic) => topic.id === id)?.label ?? 'Otros'
}
