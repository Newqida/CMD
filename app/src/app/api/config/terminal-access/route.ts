import { NextResponse } from 'next/server'
import { isTerminalForAll } from '@/lib/appSettings'

// Читает cc-terminal перед открытием shell не-администратору. Только boolean, секретов нет.
export const dynamic = 'force-dynamic'

export async function GET() {
  try {
    return NextResponse.json({ allUsers: await isTerminalForAll() })
  } catch {
    return NextResponse.json({ allUsers: false })   // БД недоступна — безопасное значение
  }
}
