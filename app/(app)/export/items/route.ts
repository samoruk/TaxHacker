import { getCurrentUser } from "@/lib/auth"
import { buildItemRows, ITEM_CSV_HEADERS, itemsCsvFilename } from "@/lib/export/item-rows"
import { getCategories } from "@/models/categories"
import { ExportFilters } from "@/models/export_and_import"
import { getProjects } from "@/models/projects"
import { getItemsForTransactions } from "@/models/transaction-items"
import { getTransactions } from "@/models/transactions"
import { format } from "@fast-csv/format"
import { NextResponse } from "next/server"

export async function GET(request: Request) {
  const url = new URL(request.url)
  const filters = Object.fromEntries(url.searchParams.entries()) as ExportFilters

  const user = await getCurrentUser()

  try {
    const { transactions } = await getTransactions(user.id, filters)
    const [items, categories, projects] = await Promise.all([
      getItemsForTransactions(
        user.id,
        transactions.map((transaction) => transaction.id)
      ),
      getCategories(user.id),
      getProjects(user.id),
    ])
    const categoryNames = new Map(categories.map((category) => [category.code, category.name]))
    const projectNames = new Map(projects.map((project) => [project.code, project.name]))

    const rows = buildItemRows(
      transactions.map((transaction) => ({
        id: transaction.id,
        issuedAt: transaction.issuedAt,
        merchant: transaction.merchant,
        category: transaction.categoryCode
          ? (categoryNames.get(transaction.categoryCode) ?? transaction.categoryCode)
          : null,
        project: transaction.projectCode
          ? (projectNames.get(transaction.projectCode) ?? transaction.projectCode)
          : null,
        currencyCode: transaction.currencyCode,
      })),
      items
    )

    let csvContent = ""
    const csvStream = format({ writeBOM: true })
    csvStream.on("data", (chunk) => {
      csvContent += chunk
    })
    const finished = new Promise((resolve, reject) => {
      csvStream.on("end", resolve)
      csvStream.on("error", reject)
    })
    csvStream.write(ITEM_CSV_HEADERS)
    for (const row of rows) {
      csvStream.write(row)
    }
    csvStream.end()
    await finished

    return new NextResponse(csvContent, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${itemsCsvFilename(new Date())}"`,
      },
    })
  } catch (error) {
    console.error("Error exporting line items:", error)
    return new NextResponse("Internal Server Error", { status: 500 })
  }
}
