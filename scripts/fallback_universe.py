"""Used only if the live Nifty 500 constituent file can't be downloaded."""
FALLBACK = {
    "Financial Services": "HDFCBANK ICICIBANK SBIN KOTAKBANK AXISBANK INDUSINDBK BAJFINANCE BAJAJFINSV "
                          "HDFCLIFE SBILIFE ICICIPRULI SHRIRAMFIN CHOLAFIN PFC RECLTD BANKBARODA PNB "
                          "CANBK MUTHOOTFIN JIOFIN LICI ICICIGI HDFCAMC BSE IDFCFIRSTB FEDERALBNK AUBANK",
    "Information Technology": "TCS INFY HCLTECH WIPRO TECHM LTIM PERSISTENT COFORGE MPHASIS OFSS",
    "Oil Gas & Consumable Fuels": "RELIANCE ONGC IOC BPCL HINDPETRO GAIL COALINDIA PETRONET",
    "Fast Moving Consumer Goods": "HINDUNILVR ITC NESTLEIND BRITANNIA TATACONSUM DABUR GODREJCP MARICO "
                                  "COLPAL VBL UNITDSPR",
    "Automobile and Auto Components": "MARUTI M&M TATAMOTORS BAJAJ-AUTO EICHERMOT HEROMOTOCO TVSMOTOR "
                                      "BOSCHLTD MOTHERSON",
    "Healthcare": "SUNPHARMA DRREDDY CIPLA DIVISLAB APOLLOHOSP LUPIN TORNTPHARM ZYDUSLIFE AUROPHARMA MAXHEALTH",
    "Metals & Mining": "TATASTEEL JSWSTEEL HINDALCO VEDL NMDC SAIL JINDALSTEL",
    "Construction": "LT",
    "Construction Materials": "ULTRACEMCO GRASIM SHREECEM AMBUJACEM",
    "Power": "NTPC POWERGRID TATAPOWER ADANIPOWER ADANIGREEN NHPC",
    "Capital Goods": "SIEMENS ABB HAL BEL BHEL CGPOWER POLYCAB CUMMINSIND",
    "Consumer Durables": "TITAN ASIANPAINT HAVELLS DIXON VOLTAS",
    "Consumer Services": "TRENT DMART ETERNAL NAUKRI INDHOTEL IRCTC",
    "Telecommunication": "BHARTIARTL INDUSTOWER",
    "Services": "ADANIPORTS ADANIENT INDIGO",
    "Chemicals": "PIDILITIND SRF UPL",
    "Realty": "DLF GODREJPROP LODHA",
}


def fallback_rows():
    rows = []
    for sector, syms in FALLBACK.items():
        for s in syms.split():
            rows.append({"symbol": s, "name": s, "sector": sector})
    return rows
