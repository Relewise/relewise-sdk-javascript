using MessagePack;
using Newtonsoft.Json;
using Newtonsoft.Json.Converters;
using Relewise.Client.DataTypes;
using Relewise.Client.DataTypes.Search.Facets.Result;
using Relewise.Client.Requests.Search;
using Relewise.Client.Requests.Tracking;
using Relewise.Client.Responses;
using Relewise.Client.Responses.Search;

internal static class Fixtures
{
    internal static void Write(JsonSerializerSettings settings, string path, Dictionary<string, string> modelNames)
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
                Score = new Score { Relevance = 0.1f, Adjusted = 91.23456f },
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
        var users = new UserDetailsCollectionResponse([[new UserResultDetails {
            LastActivityUtc = DateTimeOffset.UnixEpoch,
            Carts = new() {
                ["default"] = new CartDetails("default", DateTimeOffset.UnixEpoch,
                    [new LineItem("A", 0.1f, 4.99m)], new Money("DKK", 4.99m),
                    new() { ["Weight"] = new DataValue(0.10000000149011612) })
            }
        }]]);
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
            modelNames,
            dataValueTags = Enum.GetValues<DataValue.DataValueTypes>().ToDictionary(t => t.ToString(), t => (byte)t),
            search = Convert.ToBase64String(MessagePackSerializer.Serialize(request)),
            order = Convert.ToBase64String(MessagePackSerializer.Serialize(order)),
            response = Convert.ToBase64String(MessagePackSerializer.Serialize(response)),
            batch = Convert.ToBase64String(MessagePackSerializer.Serialize(batch)),
            users = Convert.ToBase64String(MessagePackSerializer.Serialize(users)),
            // Model a Language response with a field appended by a newer API.
            futureMap = Convert.ToBase64String(MessagePackSerializer.Serialize(
                ("en", new Dictionary<string, int> { ["key"] = 1 }))),
            futureData = Convert.ToBase64String(MessagePackSerializer.Serialize(
                ("en", new Dictionary<string, DataValue> { ["key"] = new DataValue("value") }))),
            expected = response,
            expectedBatch = batch,
            expectedUsers = users
        };
        var json = JsonConvert.SerializeObject(fixtures, Formatting.Indented, settings).ReplaceLineEndings("\n");
        File.WriteAllText(path, json + "\n");
    }
}
