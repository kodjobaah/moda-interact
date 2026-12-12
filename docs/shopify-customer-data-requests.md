# Shopify customer data requests

The authenticated `customers/data_request` webhook stores one pending record per
Shopify request and store. Shopify gets an empty acknowledgement once the record
is saved. A failed write leaves Shopify free to retry. The webhook never includes
customer data in its response.

## Store owner download

In Shopify Admin, open the customer profile and select **More actions → Request
customer data**. After Shopify sends the webhook, the store owner can open
**Moda Interact → Privacy** and download Moda's JSON export for that request.
The page lists only pending requests. It generates the file when requested,
and closing the page before receiving it leaves the request available to retry.

The app checks Shopify's current account-owner flag on each list or download
operation. Moda records the Shopify user and fulfilment time once the browser
confirms receipt of the file. A request with no matching records produces a JSON response marked
`no_match` with the requested Shopify customer ID or email. The Privacy page
shows the same identifier alongside its no-match message. An ambiguous customer match remains pending for support review.

The Privacy page shows requests in the app. Support still monitors pending
requests and handles verified owner contact outside the app, including requests
the owner cannot access or has not collected.

## Operator fallback

Run the following commands from `moda-interact` with an authorised connection to
the application's database. The privacy operator should check the pending queue
daily and fulfil requests within Shopify's 30-day window. The list contains store
domains, request IDs and dates.

```bash
node scripts/shopify-customer-data-requests.mjs list
node scripts/shopify-customer-data-requests.mjs export \
  --shop example.myshopify.com --request 9999 --output /secure/path/request-9999.json
```

The export selects Moda's customer identity, phone and consent history, recoveries
and conversation messages for the requesting store. Shopify order IDs from the
request are included for correlation. The export does not fetch additional order
data from Shopify. If an email-only request matches multiple local customer rows,
the operator must resolve the identity before releasing any data. Review the data
and scope against the Shopify request, including cases where Moda has no match.

Verify the recipient is the requesting store's owner and deliver the export using
the approved secure transfer process. The JSON file is created with owner-only
permissions and the command refuses to overwrite an existing file. Keep it out
of source control and remove local copies under the applicable retention policy.

After delivery, record fulfilment:

```bash
node scripts/shopify-customer-data-requests.mjs mark-delivered \
  --shop example.myshopify.com --request 9999
```

Delivery is manual. Exporting a file does not close the request. Marking it
delivered clears the customer and order lookup fields. The request ID and
timestamps remain available for audit and webhook deduplication.

Deploy the shared database migration before deploying the webhook change. Test
with a Shopify development-store request and a verified recipient before using
this workflow for customer data in production.
