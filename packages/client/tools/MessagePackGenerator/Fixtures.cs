using MessagePack;
using Newtonsoft.Json;
using Newtonsoft.Json.Converters;
using Relewise.Client.DataTypes;
using Relewise.Client.DataTypes.Search.Facets.Result;
using Relewise.Client.Requests.Search;
using Relewise.Client.Requests.Tracking;
using Relewise.Client.Responses.Search;

internal static class Fixtures
{
    internal static void Write(JsonSerializerSettings settings)
    {
        settings.TypeNameHandling = TypeNameHandling.Auto;
        settings.Converters.Add(new StringEnumConverter());
        var request = JsonConvert.DeserializeObject<ProductSearchRequest>("""
            {
                "language":{"value":"en"}, "currency":{"value":"DKK"}, "displayedAtLocation":"test",
                "user":{}, "take":10, "settings":{"recommendations":{}},
                "filters":{"items":[{"$type":"Relewise.Client.Requests.Filters.ProductIdFilter, Relewise.Client","productIds":["A","B"]}]}
            }
            """, settings)!;
        var response = new ProductSearchResponse {
            Hits = 1,
            Results = [new ProductResult("A", 1) {
                DisplayName = "Blå 🧢",
                SalesPrice = 42.55m,
                ViewedByUser = new ViewedByUserInfo(new DateTimeOffset(2025, 1, 2, 3, 4, 5, 123, TimeSpan.FromHours(2)), 3),
                Data = new() {
#pragma warning disable CS0618 // The server returns Money even though it is obsolete for request data.
                    ["Price"] = new DataValue(new Money("DKK", 4.99m)),
#pragma warning restore CS0618
                    ["Colors"] = new DataValue(new List<string> { "blue", "red" }),
                    ["Details"] = new DataValue(new DataObject { Data = { ["Available"] = new DataValue(true) } }),
                    ["Weight"] = new DataValue(12.5)
                }
            }],
            Facets = new ProductFacetResult { Items = { new BrandFacetResult(["abc"], []) } }
        };
        var batch = new SearchResponseCollection { Responses = [response] };
        // Deserialize the same JSON a JS caller sends. The convenience constructors populate extra fields.
        var order = JsonConvert.DeserializeObject<TrackOrderRequest>("""
            {"order":{
                "user":{}, "subtotal":{"amount":99.95,"currency":{"value":"DKK"}}, "orderNumber":"1", "cartName":"default",
                "lineItems":[{"product":{"id":"A"},"quantity":2,"lineTotal":99.95}],
                "data":{
                    "name":{"type":"String","value":"Blå"},
                    "ids":{"type":"DoubleList","value":{
                        "$type":"System.Collections.Generic.List`1[[System.Double, System.Private.CoreLib]], System.Private.CoreLib",
                        "$values":[2,3.5]
                    }}
                }
            }}
            """, settings)!;
        var fixtures = new {
            search = Convert.ToBase64String(MessagePackSerializer.Serialize(request)),
            order = Convert.ToBase64String(MessagePackSerializer.Serialize(order)),
            response = Convert.ToBase64String(MessagePackSerializer.Serialize(response)),
            batch = Convert.ToBase64String(MessagePackSerializer.Serialize(batch)),
            expected = response,
            expectedBatch = batch
        };
        var json = JsonConvert.SerializeObject(fixtures, Formatting.Indented, settings).ReplaceLineEndings("\n");
        File.WriteAllText("tests/unit-tests/messagepack.fixtures.json", json + "\n");
    }
}
